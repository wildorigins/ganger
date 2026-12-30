import type { ToolCallDetail } from "@ganger/protocol/agent-types";
import type { AgentToolCallData } from "@/types/stream";
import { stripAnsi } from "@/utils/ansi";

/** What a tool call came to, for the end of its line. The words are the reader's own. */
export type ToolLineResult =
  | { kind: "lines"; count: number }
  | { kind: "matches"; count: number }
  | { kind: "tools"; count: number }
  | { kind: "edit"; added: number; removed: number };

/** One tool call, as the Terminal and Chat looks draw it: `Bash(npm test)` and what it printed. */
export interface ToolLine {
  name: string;
  argument: string;
  output: string;
  result: ToolLineResult | null;
  /** The last line a command printed so far, while it runs. */
  newest: string | null;
  /** `stopped` is a call the agent was cut off from finishing. */
  state: "running" | "done" | "failed" | "stopped";
  /** A helper agent the session started, which has a colour of its own. */
  isSubagent: boolean;
  durationMs: number | null;
  detail: ToolCallDetail;
}

const NAMES: Partial<Record<ToolCallDetail["type"], string>> = {
  shell: "Bash",
  read: "Read",
  edit: "Edit",
  write: "Write",
  search: "Search",
  fetch: "Fetch",
  sub_agent: "Agent",
  plan: "Plan",
};

const NEWEST_WITHIN = 4000;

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

/** `mcp__docs__search` is how Claude Code names a server's tool; people read "docs search". */
function readableName(name: string): string {
  const [, server, tool] = /^mcp__(.+?)__(.+)$/.exec(name) ?? [];
  if (server && tool) return `${server} ${tool}`.replaceAll("_", " ");
  return name.charAt(0).toUpperCase() + name.slice(1);
}

function lineName(data: AgentToolCallData): string {
  const { detail } = data;
  if (detail.type === "sub_agent" && detail.subAgentType) return readableName(detail.subAgentType);
  // Claude Code's names are the ones people know. Other agents name the same tools their own way.
  if (data.provider === "claude") return readableName(data.name);
  return NAMES[detail.type] ?? readableName(data.name);
}

function firstText(input: unknown): string {
  if (typeof input === "string") return input;
  if (typeof input !== "object" || input === null) return "";
  return Object.values(input).find((value): value is string => typeof value === "string") ?? "";
}

function lineArgument(detail: ToolCallDetail): string {
  switch (detail.type) {
    case "shell":
      return detail.command;
    case "read":
    case "edit":
    case "write":
      return detail.filePath;
    case "search":
      return detail.query;
    case "fetch":
      return detail.url;
    case "sub_agent":
      return detail.description ?? "";
    case "plain_text":
      return detail.label ?? "";
    case "unknown":
      return firstText(detail.input);
    default:
      return "";
  }
}

function readOutput(detail: ToolCallDetail): string {
  switch (detail.type) {
    case "shell":
      return detail.output ?? "";
    case "search":
      return detail.content ?? detail.filePaths?.join("\n") ?? "";
    case "fetch":
      return detail.result ?? "";
    case "plain_text":
      return detail.text ?? "";
    case "plan":
      return detail.text;
    case "sub_agent": {
      const last = detail.actions?.at(-1);
      return last ? [last.toolName, last.summary].filter(Boolean).join(" ") : "";
    }
    case "unknown":
      return typeof detail.output === "string" ? detail.output : "";
    default:
      return "";
  }
}

function lineResult(detail: ToolCallDetail): ToolLineResult | null {
  if (detail.type === "read" && detail.content) {
    return { kind: "lines", count: countLines(detail.content) };
  }
  if (detail.type === "search") {
    const count = detail.numMatches ?? detail.numFiles;
    return count === undefined ? null : { kind: "matches", count };
  }
  if (detail.type === "sub_agent" && detail.actions?.length) {
    return { kind: "tools", count: detail.actions.length };
  }
  if (detail.type === "edit" || detail.type === "write") {
    return { kind: "edit", ...countEditLines(detail) };
  }
  return null;
}

/** The last line of a command's output. A progress bar writes over its own line with `\r`. */
export function newestLine(output: string | undefined): string | null {
  if (!output) return null;
  // Only the end is read, however long a build log gets.
  const lines = stripAnsi(output.slice(-NEWEST_WITHIN)).split(/[\r\n]+/);
  return lines.findLast((line) => line.trim() !== "")?.trim() ?? null;
}

function lineState(data: AgentToolCallData): ToolLine["state"] {
  if (data.status === "running") return "running";
  const { detail } = data;
  if (data.status === "failed" || (detail.type === "shell" && detail.exitCode)) return "failed";
  return "done";
}

function lineDuration(detail: ToolCallDetail): number | null {
  return (detail.type === "search" || detail.type === "fetch") && detail.durationMs !== undefined
    ? detail.durationMs
    : null;
}

const described = new WeakMap<AgentToolCallData, ToolLine>();

export function describeToolLine(data: AgentToolCallData): ToolLine {
  const known = described.get(data);
  if (known) return known;
  const line = buildToolLine(data);
  described.set(data, line);
  return line;
}

function buildToolLine(data: AgentToolCallData): ToolLine {
  const { detail } = data;
  const output = stripAnsi(readOutput(detail)).replace(/^\n+/, "").trimEnd();
  const error = typeof data.error === "string" ? data.error : "";
  return {
    name: lineName(data),
    argument: lineArgument(detail).trim(),
    output: output || error,
    result: lineResult(detail),
    newest: data.status === "running" && detail.type === "shell" ? newestLine(detail.output) : null,
    state: lineState(data),
    isSubagent: detail.type === "sub_agent",
    durationMs: lineDuration(detail),
    detail,
  };
}

/** What shows of a tool's output before it is opened: its first lines, and how many are left. */
export function foldOutput(text: string, shown: number): { text: string; hidden: number } {
  const lines = text.split("\n");
  // Folding one line away would take a line to say so.
  if (lines.length <= shown + 1) return { text, hidden: 0 };
  return { text: lines.slice(0, shown).join("\n"), hidden: lines.length - shown };
}

/** The command a message starts with, which both looks draw apart from the rest. */
export function splitCommand(text: string): { command: string; rest: string } {
  const command = /^[/!][\w:-]*(?=\s|$)/.exec(text)?.[0] ?? "";
  return command.length > 1 || command === "!"
    ? { command, rest: text.slice(command.length) }
    : { command: "", rest: text };
}
