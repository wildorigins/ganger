import { describe, expect, it } from "vitest";
import type { AgentTimelineItem, ToolCallDetail } from "@ganger/protocol/agent-types";
import { describeJobActivity, isTestCommand } from "@/board/job-activity";

function tool(
  detail: ToolCallDetail,
  options: { name?: string; status?: "running" | "completed" | "failed" } = {},
): AgentTimelineItem {
  return {
    type: "tool_call",
    callId: "c",
    name: options.name ?? "tool",
    detail,
    status: options.status ?? "running",
    error: null,
  } as AgentTimelineItem;
}

const shell = (command: string, exitCode?: number | null) =>
  ({ type: "shell", command, exitCode }) as ToolCallDetail;
const edit = { type: "edit", filePath: "a.ts" } as ToolCallDetail;
const read = { type: "read", filePath: "a.ts" } as ToolCallDetail;

describe("isTestCommand", () => {
  it("knows common test runners and leaves other commands alone", () => {
    for (const command of [
      "npm test",
      "npm run test:unit",
      "npx vitest run x",
      "cargo test",
      "pytest -q",
      "go test ./...",
    ]) {
      expect(isTestCommand(command)).toBe(true);
    }
    for (const command of ["npm install", "git status", "ls tests", "cat test.txt"]) {
      expect(isTestCommand(command)).toBe(false);
    }
  });
});

describe("describeJobActivity while working", () => {
  const running = { running: true };

  it("names the current tool", () => {
    expect(describeJobActivity([tool(shell("npm test"))], running)?.text).toBe(
      "board.activity.runningTests",
    );
    expect(describeJobActivity([tool(shell("npm install"))], running)?.text).toBe(
      "board.activity.runningCommand",
    );
    expect(describeJobActivity([tool(edit)], running)?.text).toBe("board.activity.editingFiles");
    expect(describeJobActivity([tool(read)], running)?.text).toBe("board.activity.readingFiles");
    expect(
      describeJobActivity(
        [tool({ type: "unknown", input: null, output: null }, { name: "browser_navigate" })],
        running,
      )?.text,
    ).toBe("board.activity.testingInBrowser");
  });

  it("says Writing while text streams and Working with nothing to go on", () => {
    expect(describeJobActivity([{ type: "assistant_message", text: "Hi" }], running)?.text).toBe(
      "board.activity.writing",
    );
    expect(describeJobActivity([], running)).toEqual({
      text: "board.activity.working",
      tone: "running",
    });
  });
});

describe("describeJobActivity once finished", () => {
  const finished = { running: false };

  it("reports passed checks only from a finished test run with exit status 0", () => {
    expect(
      describeJobActivity(
        [tool(edit), tool(shell("npm test", 0), { status: "completed" })],
        finished,
      ),
    ).toEqual({
      text: "board.activity.checksPassed",
      tone: "success",
    });
    expect(
      describeJobActivity([tool(shell("npm test", 1), { status: "failed" })], finished)?.text,
    ).toBe("board.activity.testsFailed");
  });

  it("claims nothing when files changed after the tests or the exit status is unknown", () => {
    expect(
      describeJobActivity(
        [tool(shell("npm test", 0), { status: "completed" }), tool(edit)],
        finished,
      ),
    ).toBeNull();
    expect(
      describeJobActivity([tool(shell("npm test", null), { status: "completed" })], finished),
    ).toBeNull();
    expect(
      describeJobActivity([tool(shell("npm install", 0), { status: "completed" })], finished),
    ).toBeNull();
  });
});
