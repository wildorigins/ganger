import type { AgentTimelineItem, ToolCallDetail, ToolCallTimelineItem } from "./agent-types.js";
import type { BoardTone } from "./board.js";

const TEST_COMMAND =
  /(^|[\s;&|(])(vitest|jest|pytest|mocha|rspec|phpunit|ctest|tox|(npm|pnpm|yarn|bun)( run)? test(:\S+)?|(cargo|go|deno|dotnet|mix|swift|gradle|\.\/gradlew|mvn|make) test|playwright test|python -m (pytest|unittest))(\s|$|;|&)/;

const BROWSER_TOOL = /browser|playwright|puppeteer|chrome|screenshot|navigate|click/i;

export function isTestCommand(command: string): boolean {
  return TEST_COMMAND.test(command.trim());
}

export interface JobActivity {
  /** An i18n key under `board.activity`. */
  text: string;
  tone: BoardTone;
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

const DEV_SERVER =
  /(^|[\s;&|])((npm|pnpm|yarn|bun)\s+(run\s+)?(dev|start|serve|preview)|vite(\s|$)|next\s+dev|astro\s+dev|nuxt\s+dev|python3?\s+-m\s+http\.server|flask\s+run|rails\s+s(erver)?|php\s+-S|hugo\s+server)/;

const LOCAL_PORT = /(?:localhost|127\.0\.0\.1|0\.0\.0\.0):(\d{2,5})/;

const PORT_FLAG = /(?:--port|-p)[=\s]+(\d{2,5})/;

export function isDevServerCommand(command: string): boolean {
  return DEV_SERVER.test(command.trim());
}

export function readServerPort(command: string, output: string | undefined): number | null {
  const fromOutput = output ? LOCAL_PORT.exec(output) : null;
  const fromFlag = PORT_FLAG.exec(command) ?? LOCAL_PORT.exec(command);
  const port = Number((fromOutput ?? fromFlag)?.[1]);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : null;
}

/** The pass and fail counts a test runner printed, when its summary is one Ganger knows. */
export function readTestCounts(output: string | undefined): {
  passed: number | null;
  failed: number | null;
} {
  if (!output) return { passed: null, failed: null };
  const tail = output.slice(-4000);
  const number = (pattern: RegExp) => {
    const matches = [...tail.matchAll(pattern)];
    const last = matches.at(-1)?.[1];
    return last === undefined ? null : Number(last);
  };
  return {
    passed: number(/(\d+)\s+(?:tests?\s+)?passed/gi) ?? number(/\bok\s+(\d+)\s+tests?/gi),
    failed: number(/(\d+)\s+(?:tests?\s+)?failed/gi),
  };
}

export function countLines(text: string | undefined): number {
  if (!text) return 0;
  return text.split("\n").filter((line, index, all) => index < all.length - 1 || line !== "")
    .length;
}

/** Lines an edit added and removed, from its diff when there is one. */
export function countEditLines(detail: ToolCallDetail): { added: number; removed: number } {
  if (detail.type === "write") return { added: countLines(detail.content), removed: 0 };
  if (detail.type !== "edit") return { added: 0, removed: 0 };
  if (detail.unifiedDiff) {
    let added = 0;
    let removed = 0;
    const lines = detail.unifiedDiff.split("\n");
    // The file names come before the first change. After it, `---` is a removed line of dashes.
    const firstChange = lines.findIndex((line) => line.startsWith("@@"));
    for (const [index, line] of lines.entries()) {
      const isHeader = firstChange < 0 || index < firstChange;
      if (isHeader && (line.startsWith("+++") || line.startsWith("---"))) continue;
      if (line.startsWith("+")) added += 1;
      else if (line.startsWith("-")) removed += 1;
    }
    return { added, removed };
  }
  return { added: countLines(detail.newString), removed: countLines(detail.oldString) };
}
