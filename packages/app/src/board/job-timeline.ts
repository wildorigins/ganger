import type { AgentTimelineItem, ToolCallDetail } from "@ganger/protocol/agent-types";
import type {
  AgentToolCallData,
  CompactionItem,
  NotificationItem,
  StreamItem,
  TodoEntry,
  TodoListItem,
  UserMessageItem,
} from "@/types/stream";
import { stripAnsi } from "@/utils/ansi";
import { describeJobActivity, isTestCommand } from "@/board/job-activity";
import { countEditLines, describeToolLine, type ToolLine } from "@/board/tool-lines";

/** One line in the job's chat that stands for a run of the agent's tool calls of one kind. */
export interface ToolGroup {
  kind: "read" | "edit" | "tests" | "server" | "command" | "web" | "other";
  /** Files read or edited, commands run or pages looked at, for the expanded list. */
  entries: string[];
  added: number;
  removed: number;
  passed: number | null;
  failed: number | null;
  port: number | null;
  running: boolean;
  /** The agent was cut off before the last of it finished. */
  stopped: boolean;
  failedRun: boolean;
}

export type JobChatRow =
  | { type: "user"; id: string; message: UserMessageItem }
  | { type: "assistant"; id: string; text: string }
  | { type: "tools"; id: string; group: ToolGroup }
  /** One tool call, in the looks that give each its own line. */
  | { type: "tool"; id: string; tool: ToolLine }
  | { type: "todos"; id: string; items: TodoEntry[] }
  /** What a command the user typed after `!` printed. The command is the message above it. */
  | { type: "output"; id: string; text: string; exitCode: number | null }
  | { type: "compaction"; id: string; item: CompactionItem }
  | { type: "notice"; id: string; item: NotificationItem }
  /** A tool call one of the user's hooks refused. */
  | { type: "blocked"; id: string; entry: string; reason: string };

const DEV_SERVER =
  /(^|[\s;&|])((npm|pnpm|yarn|bun)\s+(run\s+)?(dev|start|serve|preview)|vite(\s|$)|next\s+dev|astro\s+dev|nuxt\s+dev|python3?\s+-m\s+http\.server|flask\s+run|rails\s+s(erver)?|php\s+-S|hugo\s+server)/;
const LOCAL_PORT = /(?:localhost|127\.0\.0\.1|0\.0\.0\.0):(\d{2,5})/;
const PORT_FLAG = /(?:--port|-p)[=\s]+(\d{2,5})/;
const TYPES_COMMAND =
  /(^|[\s;&|/])(tsc|tsgo|vue-tsc|mypy|pyright|(npm|pnpm|yarn|bun)\s+(run\s+)?(typecheck|type-check|types|check-types|tsc)|cargo\s+check)(\s|$)/;
const LINT_COMMAND =
  /(^|[\s;&|/])(eslint|oxlint|biome\s+(check|lint)|ruff(\s+check)?|flake8|pylint|golangci-lint|cargo\s+clippy|stylelint|(npm|pnpm|yarn|bun)\s+(run\s+)?lint(:\S+)?)(\s|$)/;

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

function groupKind(detail: ToolCallDetail): ToolGroup["kind"] {
  switch (detail.type) {
    case "read":
    case "search":
      return "read";
    case "edit":
    case "write":
      return "edit";
    case "fetch":
      return "web";
    case "shell":
      if (isTestCommand(detail.command)) return "tests";
      if (isDevServerCommand(detail.command)) return "server";
      return "command";
    default:
      return "other";
  }
}

function entryFor(data: AgentToolCallData): string {
  const detail = data.detail;
  switch (detail.type) {
    case "read":
    case "edit":
    case "write":
      return detail.filePath;
    case "search":
      return detail.query;
    case "shell":
      return detail.command;
    case "fetch":
      return detail.url;
    default:
      return data.name;
  }
}

function emptyGroup(kind: ToolGroup["kind"]): ToolGroup {
  return {
    kind,
    entries: [],
    added: 0,
    removed: 0,
    passed: null,
    failed: null,
    port: null,
    running: false,
    stopped: false,
    failedRun: false,
  };
}

function addToGroup(group: ToolGroup, data: AgentToolCallData): void {
  const entry = entryFor(data);
  if (!group.entries.includes(entry)) group.entries.push(entry);
  if (data.status === "running") group.running = true;
  const detail = data.detail;
  if (detail.type === "edit" || detail.type === "write") {
    const lines = countEditLines(detail);
    group.added += lines.added;
    group.removed += lines.removed;
  }
  if (detail.type === "shell") {
    const failed =
      data.status === "failed" || (typeof detail.exitCode === "number" && detail.exitCode !== 0);
    group.failedRun = failed;
    if (group.kind === "tests") {
      const counts = readTestCounts(detail.output);
      group.passed = counts.passed;
      group.failed = counts.failed;
    }
    if (group.kind === "server") group.port = readServerPort(detail.command, detail.output);
  }
}

function settleGroups(rows: readonly JobChatRow[]): void {
  for (const row of rows) {
    if (row.type === "tools" && row.group.running) {
      row.group.running = false;
      row.group.stopped = true;
    }
    if (row.type === "tool" && row.tool.state === "running") row.tool.state = "stopped";
  }
}

/** Each change to the steps sends the whole list, so only the latest one shows. */
function moveTodos(rows: JobChatRow[], item: TodoListItem): void {
  const earlier = rows.findIndex((row) => row.type === "todos");
  if (earlier >= 0) rows.splice(earlier, 1);
  rows.push({ type: "todos", id: item.id, items: item.items });
}

/** What a command the user typed printed, once it is done and there is something to show. */
function readTypedOutput(
  data: AgentToolCallData,
): { text: string; exitCode: number | null } | null {
  const { detail } = data;
  if (detail.type !== "shell" || data.metadata?.typedByUser !== true) return null;
  if (data.status === "running") return null;
  const text = stripAnsi(detail.output ?? "").trimEnd();
  const exitCode = detail.exitCode ?? null;
  return text || exitCode ? { text, exitCode } : null;
}

/** The row a tool call has to itself, or null when it folds in with others of its kind. */
function ownToolRow(id: string, data: AgentToolCallData, toolLines: boolean): JobChatRow | null {
  const reason = data.metadata?.hookBlock;
  if (typeof reason === "string") return { type: "blocked", id, entry: entryFor(data), reason };
  const output = readTypedOutput(data);
  if (output) return { type: "output", id, ...output };
  return toolLines ? { type: "tool", id, tool: describeToolLine(data) } : null;
}

/** The row for anything but a tool call or the plan's steps; null when there is nothing to show. */
function messageRow(item: StreamItem, isWorking: boolean): JobChatRow | null {
  if (item.kind === "user_message") return { type: "user", id: item.id, message: item };
  if (item.kind === "assistant_message") {
    return item.text.trim() ? { type: "assistant", id: item.id, text: item.text } : null;
  }
  if (item.kind === "compaction") {
    return isWorking || item.status === "completed"
      ? { type: "compaction", id: item.id, item }
      : null;
  }
  return item.kind === "notification" ? { type: "notice", id: item.id, item } : null;
}

/**
 * The chat as the job view shows it: the user's messages, what the agent said, and each run of
 * tool calls of one kind folded into a line such as "Read 6 files" or "Ran the tests". Once the
 * agent stops, whatever it was cut off from finishing no longer counts as running.
 *
 * With `toolLines` every call is a row of its own and the plan's steps sit where they last changed,
 * as a terminal shows them.
 */
export function buildJobChatRows(
  items: readonly StreamItem[],
  { isWorking = true, toolLines = false }: { isWorking?: boolean; toolLines?: boolean } = {},
): JobChatRow[] {
  const rows: JobChatRow[] = [];
  let open: { id: string; group: ToolGroup } | null = null;
  for (const item of items) {
    if (item.kind === "tool_call" && item.payload.source === "agent") {
      const data = item.payload.data;
      const own = ownToolRow(item.id, data, toolLines);
      if (own) {
        open = null;
        rows.push(own);
        continue;
      }
      const kind = groupKind(data.detail);
      if (!open || open.group.kind !== kind) {
        open = { id: item.id, group: emptyGroup(kind) };
        rows.push({ type: "tools", id: open.id, group: open.group });
      }
      addToGroup(open.group, data);
      continue;
    }
    if (item.kind === "todo_list") {
      if (toolLines) moveTodos(rows, item);
      continue;
    }
    const row = messageRow(item, isWorking);
    if (!row) continue;
    open = null;
    rows.push(row);
  }
  if (!isWorking) settleGroups(rows);
  return rows;
}

export type CheckState = "passed" | "failed" | "running" | "none";

export interface JobChecks {
  tests: { state: CheckState; passed: number | null };
  types: { state: CheckState };
  lint: { state: CheckState };
  /** A dev server the agent started, for Preview to open. */
  serverPort: number | null;
}

function checkState(data: AgentToolCallData, exitCode: number | null | undefined): CheckState {
  if (data.status === "running") return "running";
  if (data.status === "failed" || (typeof exitCode === "number" && exitCode !== 0)) return "failed";
  if (data.status === "completed") return "passed";
  return "none";
}

/** The latest run of the tests, the type checker and the linter, read from the job's commands. */
export function readJobChecks(items: readonly StreamItem[]): JobChecks {
  const checks: JobChecks = {
    tests: { state: "none", passed: null },
    types: { state: "none" },
    lint: { state: "none" },
    serverPort: null,
  };
  for (const item of items) {
    if (item.kind !== "tool_call" || item.payload.source !== "agent") continue;
    const data = item.payload.data;
    if (data.detail.type !== "shell") continue;
    const { command, output, exitCode } = data.detail;
    if (isTestCommand(command)) {
      checks.tests = { state: checkState(data, exitCode), passed: readTestCounts(output).passed };
    }
    if (TYPES_COMMAND.test(command)) checks.types = { state: checkState(data, exitCode) };
    if (LINT_COMMAND.test(command)) checks.lint = { state: checkState(data, exitCode) };
    if (isDevServerCommand(command)) {
      checks.serverPort = readServerPort(command, output) ?? checks.serverPort;
    }
  }
  return checks;
}

/** Whether an address is on the Network list, counting `*.domain` entries for its subdomains. */
export function isHostAllowed(
  host: string,
  allowed: readonly { host: string; enabled: boolean }[],
): boolean {
  const name = host.toLowerCase();
  return allowed.some((entry) => {
    if (!entry.enabled) return false;
    const pattern = entry.host.toLowerCase();
    if (pattern.startsWith("*."))
      return name === pattern.slice(2) || name.endsWith(pattern.slice(1));
    return name === pattern;
  });
}

/** Files the agent has edited or created in this job, for the count beside Changes. */
export function countEditedFiles(items: readonly StreamItem[]): number {
  const files = new Set<string>();
  for (const item of items) {
    if (item.kind !== "tool_call" || item.payload.source !== "agent") continue;
    const detail = item.payload.data.detail;
    if (detail.type === "edit" || detail.type === "write") files.add(detail.filePath);
  }
  return files.size;
}

/** What a working agent is doing now, as an i18n key, from the end of its chat. */
export function jobActivityKey(items: readonly StreamItem[]): string {
  const last = items.at(-1);
  if (last?.kind === "tool_call" && last.payload.source === "agent") {
    const data = last.payload.data;
    const item: AgentTimelineItem = {
      type: "tool_call",
      callId: data.callId,
      name: data.name,
      status: data.status,
      error: null,
      detail: data.detail,
    };
    return describeJobActivity([item], { running: true })?.text ?? "board.activity.working";
  }
  if (last?.kind === "assistant_message") return "board.activity.writing";
  if (last?.kind === "thought") return "board.activity.thinking";
  return "board.activity.working";
}
