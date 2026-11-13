import type { AgentTimelineItem, ToolCallTimelineItem } from "@ganger/protocol/agent-types";
import type { BoardTone } from "@/board/board-model";

export interface JobActivity {
  /** An i18n key under `board.activity`. */
  text: string;
  tone: BoardTone;
}

const TEST_COMMAND =
  /(^|[\s;&|(])(vitest|jest|pytest|mocha|rspec|phpunit|ctest|tox|(npm|pnpm|yarn|bun)( run)? test(:\S+)?|(cargo|go|deno|dotnet|mix|swift|gradle|\.\/gradlew|mvn|make) test|playwright test|python -m (pytest|unittest))(\s|$|;|&)/;
const BROWSER_TOOL = /browser|playwright|puppeteer|chrome|screenshot|navigate|click/i;

export function isTestCommand(command: string): boolean {
  return TEST_COMMAND.test(command.trim());
}

function describeToolCall(item: ToolCallTimelineItem): string {
  if (BROWSER_TOOL.test(item.name)) return "board.activity.testingInBrowser";
  switch (item.detail.type) {
    case "shell":
      return isTestCommand(item.detail.command)
        ? "board.activity.runningTests"
        : "board.activity.runningCommand";
    case "read":
    case "search":
      return "board.activity.readingFiles";
    case "edit":
    case "write":
      return "board.activity.editingFiles";
    case "fetch":
      return "board.activity.readingWebPage";
    case "sub_agent":
      return "board.activity.delegating";
    case "plan":
      return "board.activity.planning";
    default:
      return "board.activity.working";
  }
}

/** What a working agent is doing right now, from the end of its timeline. */
function describeRunning(items: readonly AgentTimelineItem[]): JobActivity {
  const last = items.at(-1);
  if (!last) return { text: "board.activity.working", tone: "running" };
  if (last.type === "tool_call") return { text: describeToolCall(last), tone: "running" };
  if (last.type === "assistant_message") return { text: "board.activity.writing", tone: "running" };
  if (last.type === "reasoning") return { text: "board.activity.thinking", tone: "running" };
  return { text: "board.activity.working", tone: "running" };
}

/**
 * The result of the last test run, but only when nothing was edited after it and its exit status
 * is known; anything less would claim more than the timeline shows.
 */
function describeFinished(items: readonly AgentTimelineItem[]): JobActivity | null {
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (item.type !== "tool_call") continue;
    const detail = item.detail;
    if (detail.type === "edit" || detail.type === "write") return null;
    if (detail.type !== "shell" || !isTestCommand(detail.command)) continue;
    if (item.status !== "completed" && item.status !== "failed") return null;
    if (detail.exitCode === 0) return { text: "board.activity.checksPassed", tone: "success" };
    if (typeof detail.exitCode === "number")
      return { text: "board.activity.testsFailed", tone: "warning" };
    return null;
  }
  return null;
}

export function describeJobActivity(
  items: readonly AgentTimelineItem[],
  input: { running: boolean },
): JobActivity | null {
  return input.running ? describeRunning(items) : describeFinished(items);
}
