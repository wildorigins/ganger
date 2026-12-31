import { describe, expect, it } from "vitest";
import type { ToolCallDetail } from "@ganger/protocol/agent-types";
import type { StreamItem } from "@/types/stream";
import { countEditLines, readServerPort, readTestCounts } from "@ganger/protocol/job-activity";
import {
  buildJobChatRows,
  describeJobStep,
  isHostAllowed,
  keepSameRows,
  readJobChecks,
} from "@/board/job-timeline";
import { foldOutput, splitCommand } from "@/board/tool-lines";

let next = 0;
function tool(
  detail: ToolCallDetail,
  status: "running" | "completed" | "failed" = "completed",
): StreamItem {
  next += 1;
  return {
    kind: "tool_call",
    id: `t${next}`,
    timestamp: new Date(),
    payload: {
      source: "agent",
      data: {
        provider: "claude",
        callId: `c${next}`,
        name: detail.type,
        status,
        error: null,
        detail,
      },
    },
  };
}

function say(text: string): StreamItem {
  next += 1;
  return { kind: "assistant_message", id: `m${next}`, text, timestamp: new Date() };
}

describe("buildJobChatRows with a line per tool", () => {
  const lines = (items: StreamItem[], isWorking = true) =>
    buildJobChatRows(items, { toolLines: true, isWorking });

  it("gives every call its own row, named as the agent names it", () => {
    const rows = lines([
      tool({ type: "read", filePath: "src/a.ts", content: "one\ntwo\n" }),
      tool({ type: "read", filePath: "src/b.ts" }),
      tool({
        type: "shell",
        command: "npm test",
        exitCode: 1,
        output: "\u001b[31mfailed\u001b[0m\n",
      }),
    ]);
    expect(rows.map((row) => row.type)).toEqual(["tool", "tool", "tool"]);
    expect(rows[0]).toMatchObject({
      tool: { name: "Read", argument: "src/a.ts", result: { kind: "lines", count: 2 } },
    });
    expect(rows[2]).toMatchObject({ tool: { state: "failed", output: "failed" } });
  });

  it("shows the plan's steps once, where they last changed", () => {
    const todos = (id: string, completed: boolean): StreamItem => ({
      kind: "todo_list",
      id,
      timestamp: new Date(),
      provider: "claude",
      items: [{ text: "Look", completed }],
      activity: { type: "created", count: 1 },
    });
    const rows = lines([todos("a", false), say("Looking."), todos("b", true)]);
    expect(rows.map((row) => row.type)).toEqual(["assistant", "todos"]);
    expect(rows[1]).toMatchObject({ id: "b" });
  });

  it("settles a call the agent was cut off from finishing", () => {
    const items = [tool({ type: "shell", command: "sleep 60" }, "running")];
    expect(lines(items)[0]).toMatchObject({ tool: { state: "running" } });
    expect(lines(items, false)[0]).toMatchObject({ tool: { state: "stopped" } });
  });
});

describe("tool output and commands", () => {
  it("folds long output but never to hide a single line", () => {
    expect(foldOutput("a\nb\nc\nd", 3)).toEqual({ text: "a\nb\nc\nd", hidden: 0 });
    expect(foldOutput("a\nb\nc\nd\ne", 3)).toEqual({ text: "a\nb\nc", hidden: 2 });
  });

  it("splits a command from what follows it, and leaves a path alone", () => {
    expect(splitCommand("/review the page")).toEqual({ command: "/review", rest: " the page" });
    expect(splitCommand("/home/sam is full")).toEqual({ command: "", rest: "/home/sam is full" });
  });

  it("counts a removed line that starts with dashes", () => {
    const unifiedDiff = "--- a.sql\n+++ a.sql\n@@ -1,2 +1 @@\n--- old note\n+select 1;";
    expect(countEditLines({ type: "edit", filePath: "a.sql", unifiedDiff })).toEqual({
      added: 1,
      removed: 1,
    });
  });
});

describe("buildJobChatRows", () => {
  it("gives parts of one message their own rows when they arrive under the same id", () => {
    const [first, second] = [say("Reading."), say("Done.")];
    const rows = buildJobChatRows([
      { ...first, id: "message" },
      tool({ type: "read", filePath: "src/a.ts" }),
      { ...second, id: "message" },
    ]);
    expect(new Set(rows.map((row) => row.id)).size).toBe(3);
    expect(rows.at(-1)?.id).toBe("message");
  });

  it("folds runs of tool calls into one line each", () => {
    const rows = buildJobChatRows([
      { kind: "user_message", id: "u1", text: "Build the page", timestamp: new Date() },
      say("I'll add a Reminders section."),
      tool({ type: "read", filePath: "src/a.ts" }),
      tool({ type: "read", filePath: "src/b.ts" }),
      tool({ type: "search", query: "Settings" }),
      tool({ type: "edit", filePath: "src/a.ts", unifiedDiff: "--- a\n+++ b\n+one\n+two\n-old" }),
      tool({ type: "write", filePath: "src/c.ts", content: "a\nb\nc\n" }),
      tool({
        type: "shell",
        command: "npm test",
        exitCode: 0,
        output: "Tests  41 passed (41)",
      }),
      tool(
        { type: "shell", command: "npm run dev", output: "Local: http://localhost:5173/" },
        "running",
      ),
      say("The page works."),
    ]);
    expect(rows.map((row) => row.type)).toEqual([
      "user",
      "assistant",
      "tools",
      "tools",
      "tools",
      "tools",
      "assistant",
    ]);
    const groups = rows.flatMap((row) => (row.type === "tools" ? [row.group] : []));
    expect(groups[0]).toMatchObject({
      kind: "read",
      entries: ["src/a.ts", "src/b.ts", "Settings"],
    });
    expect(groups[1]).toMatchObject({ kind: "edit", added: 5, removed: 1 });
    expect(groups[2]).toMatchObject({ kind: "tests", passed: 41, failedRun: false });
    expect(groups[3]).toMatchObject({ kind: "server", port: 5173, running: true });
  });

  it("shows nothing as still going once the agent has stopped", () => {
    const items: StreamItem[] = [
      tool({ type: "search", query: "Settings" }, "running"),
      { kind: "compaction", id: "p1", status: "loading", timestamp: new Date() },
    ];
    expect(buildJobChatRows(items, { isWorking: true }).map((row) => row.type)).toEqual([
      "tools",
      "compaction",
    ]);
    const [row, ...rest] = buildJobChatRows(items, { isWorking: false });
    expect(row).toMatchObject({ type: "tools", group: { running: false } });
    expect(rest).toEqual([]);
  });
});

describe("readJobChecks", () => {
  it("reports the latest run of each check", () => {
    const checks = readJobChecks([
      tool({ type: "shell", command: "npx vitest run", exitCode: 1, output: "3 failed" }),
      tool({ type: "shell", command: "npx vitest run", exitCode: 0, output: "41 passed" }),
      tool({ type: "shell", command: "npm run typecheck", exitCode: 0 }),
      tool({ type: "shell", command: "npm run lint" }, "running"),
    ]);
    expect(checks).toEqual({
      tests: { state: "passed", passed: 41 },
      types: { state: "passed" },
      lint: { state: "running" },
      serverPort: null,
    });
  });
});

describe("small readers", () => {
  it("reads test counts, ports and edit sizes", () => {
    expect(readTestCounts("Tests: 2 failed, 110 passed, 112 total")).toEqual({
      passed: 110,
      failed: 2,
    });
    expect(readTestCounts(undefined)).toEqual({ passed: null, failed: null });
    expect(readServerPort("vite --port 4000", undefined)).toBe(4000);
    expect(readServerPort("npm run dev", "ready on http://127.0.0.1:3000")).toBe(3000);
    expect(
      countEditLines({ type: "edit", filePath: "a", oldString: "x\ny", newString: "z" }),
    ).toEqual({ added: 1, removed: 2 });
  });
});

describe("isHostAllowed", () => {
  it("matches addresses and *.domain entries that are on", () => {
    const allowed = [
      { host: "registry.npmjs.org", enabled: true },
      { host: "*.pypi.org", enabled: true },
      { host: "crates.io", enabled: false },
    ];
    expect(isHostAllowed("registry.npmjs.org", allowed)).toBe(true);
    expect(isHostAllowed("files.pypi.org", allowed)).toBe(true);
    expect(isHostAllowed("crates.io", allowed)).toBe(false);
    expect(isHostAllowed("evil-pypi.org", allowed)).toBe(false);
  });
});

describe("describeJobStep", () => {
  it.each([
    [{ type: "read", filePath: "src/checkout/price-lines.ts" }, "reading", "price-lines.ts"],
    [{ type: "shell", command: "cd app && npm test\necho done" }, "running", "npm test"],
    [{ type: "search", query: "useOrders" }, "searching", "useOrders"],
  ] as [ToolCallDetail, string, string][])("names what a call works on", (detail, key, name) => {
    expect(describeJobStep([tool(detail, "running")])).toEqual({
      key: `job.chat.step.${key}`,
      name,
    });
  });

  it("names the call still going when a later one finished first", () => {
    const items = [
      tool({ type: "shell", command: "npm test" }, "running"),
      tool({ type: "read", filePath: "a.ts" }, "completed"),
    ];
    expect(describeJobStep(items).name).toBe("npm test");
  });

  it("does not go on naming a call that has finished", () => {
    const items = [tool({ type: "read", filePath: "a.ts" }, "completed")];
    expect(describeJobStep(items)).toEqual({ key: "board.activity.thinking" });
    expect(describeJobStep([...items, say("Done.")])).toEqual({ key: "board.activity.writing" });
    expect(describeJobStep([])).toEqual({ key: "board.activity.working" });
  });
});

describe("a running command", () => {
  const running = (output: string) =>
    tool({ type: "shell", command: "npm test", output }, "running");

  it("has the newest line it printed, past colours and progress bars", () => {
    const items = [running("one\n\u001b[32mtwo\u001b[0m\n10%\r55%\n\n")];
    expect(buildJobChatRows(items)[0]).toMatchObject({ group: { newest: "55%" } });
    expect(buildJobChatRows(items, { toolLines: true })[0]).toMatchObject({
      tool: { newest: "55%" },
    });
  });

  it("has none once it is done or cut off", () => {
    const done = tool({ type: "shell", command: "npm test", output: "ok" }, "completed");
    expect(buildJobChatRows([done])[0]).toMatchObject({ group: { newest: null } });
    expect(
      buildJobChatRows([running("one")], { isWorking: false, toolLines: true })[0],
    ).toMatchObject({ tool: { newest: null } });
  });
});

describe("keepSameRows", () => {
  it("draws again only the row that changed", () => {
    const start = [tool({ type: "read", filePath: "a.ts" }, "completed"), say("One")];
    const longer = [start[0], { ...start[1], text: "One two" } as StreamItem];
    const before = buildJobChatRows(start);
    const after = keepSameRows(before, buildJobChatRows(longer));
    expect(after[0]).toBe(before[0]);
    expect(after[1]).not.toBe(before[1]);
    expect(after[1]).toMatchObject({ text: "One two" });
  });
});
