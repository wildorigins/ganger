import net from "node:net";
import path from "node:path";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { chatEntries, type ChatRow } from "./chat-entries.js";
import { PhoneStream } from "./phone-stream.js";
import { answerFor, questionOf, requestFor, type OpenForms } from "./questions.js";
import { phoneDiff, reviewAttachment } from "./job-diff.js";

const logger = { warn: vi.fn(), debug: vi.fn() };

describe("a slow phone", () => {
  let dir: string;
  let server: net.Server;
  let phone: net.Socket;
  let stream: PhoneStream;

  beforeEach(async () => {
    dir = mkdtempSync(path.join(os.tmpdir(), "ganger-stream-"));
    const file = path.join(dir, "s");
    const accepted = new Promise<net.Socket>((resolve) => {
      server = net.createServer(resolve);
    });
    await new Promise<void>((resolve) => server.listen(file, resolve));
    phone = net.connect(file);
    phone.pause();
    stream = new PhoneStream("phone", await accepted, logger);
  });

  afterEach(() => {
    phone.destroy();
    stream.close();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });

  test("is behind while it does not read, and catches up", async () => {
    let caughtUp = 0;
    stream.onCaughtUp(() => (caughtUp += 1));
    while (!stream.isBehind) stream.event("chat", { text: "x".repeat(100_000) });
    expect(caughtUp).toBe(0);
    phone.resume();
    await vi.waitFor(() => expect(caughtUp).toBe(1));
    expect(stream.isBehind).toBe(false);
  });

  test("is let go when it asks on without ever reading", async () => {
    let closed = 0;
    stream.onClose(() => (closed += 1));
    for (let sent = 0; sent < 30; sent += 1) stream.event("chat", { text: "x".repeat(900_000) });
    expect(stream.isClosed).toBe(true);
    expect(closed).toBe(1);
  });

  test("never gets a line over the limit", async () => {
    let heard = "";
    phone.on("data", (data) => (heard += data));
    phone.resume();
    stream.serve(async () => ({ text: "x".repeat(2 * 1024 * 1024) }));
    stream.event("chat", { text: "x".repeat(2 * 1024 * 1024) });
    phone.write('{"id":4,"method":"job.review"}\n');
    await vi.waitFor(() => expect(heard).toContain("\n"));
    expect(JSON.parse(heard)).toMatchObject({ id: 4, error: { code: "failed" } });
  });
});

describe("a job's chat", () => {
  const row = (seqStart: number, item: ChatRow["item"]): ChatRow => ({
    seqStart,
    item,
    timestamp: "2026-12-31T10:00:00Z",
  });
  const run = (seq: number, command: string, output: string, exitCode: number) =>
    row(seq, {
      type: "tool_call",
      callId: String(seq),
      name: "Bash",
      status: "completed",
      error: null,
      detail: { type: "shell", command, output, exitCode },
    });

  test("keeps each run of tool calls together, and leaves Ganger's own notes out", () => {
    const entries = chatEntries(
      [
        row(1, { type: "user_message", text: "Go" }),
        run(2, "npm test", "3 passed", 0),
        row(3, { type: "reasoning", text: "Hm" }),
        run(4, "ls none", "", 2),
        row(5, { type: "user_message", text: "<ganger-system>Checks failed</ganger-system>" }),
        row(6, { type: "assistant_message", text: "Done" }),
      ],
      "/shop",
    );
    expect(entries.map(({ key, kind }) => [key, kind])).toEqual([
      ["e1", "user"],
      ["e2", "tools"],
      ["e6", "text"],
    ]);
    expect(entries[1]!.tools).toEqual([
      { icon: "run", text: "npm test", result: "3 passed", failed: false },
      { icon: "run", text: "ls none", result: "Exit 2", failed: true },
    ]);
  });
});

describe("answers", () => {
  const forms: OpenForms = new Map();
  const plan = {
    id: "p",
    provider: "claude",
    name: "ExitPlanMode",
    kind: "plan" as const,
    input: { plan: "1. Do it" },
    actions: [
      { id: "keep", label: "Keep planning", behavior: "deny" as const },
      { id: "go", label: "Go", behavior: "allow" as const, variant: "primary" as const },
    ],
  };

  test("a plan shows its own choices, and each gives its own answer", () => {
    expect(questionOf(plan, forms)).toEqual({
      requestId: "p",
      text: "1. Do it",
      options: [
        { id: "keep", label: "Keep planning", primary: false },
        { id: "go", label: "Go", primary: true },
      ],
      freeText: false,
    });
    expect(answerFor(plan, { optionId: "go" }, forms)).toEqual({
      kind: "done",
      response: { behavior: "allow", selectedActionId: "go" },
    });
    expect(answerFor(plan, { optionId: "keep" }, forms)).toMatchObject({
      response: { behavior: "deny", selectedActionId: "keep" },
    });
    expect(() => answerFor(plan, { text: "sure" }, forms)).toThrow();
    expect(() => requestFor([plan], "other", forms)).toThrow("no longer open");
  });
});

describe("a file's changes", () => {
  const file = {
    path: "a.js",
    isNew: false,
    isDeleted: false,
    additions: 1,
    deletions: 0,
    hunks: [
      {
        oldStart: 4,
        oldCount: 1,
        newStart: 4,
        newCount: 2,
        lines: [
          { type: "header" as const, content: "@@ -4 +4,2 @@" },
          { type: "context" as const, content: "four" },
          { type: "add" as const, content: "five" },
        ],
      },
    ],
  };

  test("carry their line numbers, and stop at a size a phone can take", () => {
    expect(phoneDiff(file).lines.map((line) => [line.kind, line.old, line.new])).toEqual([
      ["hunk", null, null],
      ["context", 4, 4],
      ["add", null, 5],
    ]);
    const line = { type: "add" as const, content: "x".repeat(1500) };
    const long = { ...file, hunks: [{ ...file.hunks[0]!, lines: Array(4000).fill(line) }] };
    const { lines, truncated } = phoneDiff(long);
    expect(truncated).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(lines))).toBeLessThan(1024 * 1024);
  });

  test("a comment keeps its quote when the line has moved since", () => {
    const comment = { path: "a.js", line: 5, side: "new" as const, text: "Why?" };
    const attach = (quote: string) =>
      reviewAttachment({
        cwd: "/shop",
        baseRef: "main",
        files: [file],
        comments: [{ ...comment, quote }],
      }).comments[0]!.context;
    expect(attach("five")).toMatchObject({ hunkHeader: "@@ -4 +4,2 @@", lines: [{}, {}] });
    expect(attach("six")).toMatchObject({ targetLine: { content: "six" }, lines: [{}] });
  });
});
