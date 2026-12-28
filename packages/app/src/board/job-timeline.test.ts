import { describe, expect, it } from "vitest";
import type { ToolCallDetail } from "@ganger/protocol/agent-types";
import type { StreamItem } from "@/types/stream";
import {
  buildJobChatRows,
  countEditLines,
  isHostAllowed,
  readJobChecks,
  readServerPort,
  readTestCounts,
} from "@/board/job-timeline";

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

describe("buildJobChatRows", () => {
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
