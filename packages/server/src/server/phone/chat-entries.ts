import path from "node:path";
import type { ToolCallDetail, ToolCallTimelineItem } from "@ganger/protocol/agent-types";
import { countEditLines, isTestCommand, readTestCounts } from "@ganger/protocol/job-activity";
import type { AgentTimelineItem } from "../agent/agent-sdk-types.js";
import { SYSTEM_NOTE_PREFIX } from "../jobs/job-history.js";
import { clip, type PhoneChatEntry, type PhoneTool, type PhoneToolIcon } from "./phone-types.js";

const TEXT_LIMIT = 20_000;
const TOOL_LIMIT = 300;
const TOOLS_PER_ENTRY = 50;

export interface ChatRow {
  item: AgentTimelineItem;
  seqStart: number;
  timestamp: string;
}

const ICONS: Partial<Record<ToolCallDetail["type"], PhoneToolIcon>> = {
  read: "read",
  edit: "edit",
  write: "edit",
  shell: "run",
  search: "search",
  fetch: "web",
};

function fileName(file: string, cwd: string): string {
  const relative = path.isAbsolute(file) ? path.relative(cwd, file) : file;
  return relative.startsWith("..") ? file : relative;
}

function toolText(item: ToolCallTimelineItem, cwd: string): string {
  const { detail } = item;
  switch (detail.type) {
    case "read":
    case "edit":
    case "write":
      return fileName(detail.filePath, cwd);
    case "search":
      return detail.query;
    case "shell":
      return detail.command.trim();
    case "fetch":
      return detail.url;
    case "sub_agent":
      return detail.description ?? item.name;
    default:
      return item.name;
  }
}

function toolResult(detail: ToolCallDetail): string | null {
  if (detail.type === "edit" || detail.type === "write") {
    const { added, removed } = countEditLines(detail);
    return added + removed > 0 ? `+${added} -${removed}` : null;
  }
  if (detail.type !== "shell") return null;
  if (isTestCommand(detail.command)) {
    const { passed, failed } = readTestCounts(detail.output);
    if (failed) return `${failed} failed`;
    if (passed !== null) return `${passed} passed`;
  }
  return detail.exitCode ? `Exit ${detail.exitCode}` : null;
}

function toolOf(item: ToolCallTimelineItem, cwd: string): PhoneTool {
  const { detail } = item;
  const exited = detail.type === "shell" && Boolean(detail.exitCode);
  return {
    icon: ICONS[detail.type] ?? "other",
    text: clip(toolText(item, cwd), TOOL_LIMIT),
    result: toolResult(detail),
    failed: item.status === "failed" || exited,
  };
}

function wordsOf(item: AgentTimelineItem): Pick<PhoneChatEntry, "kind" | "text"> | null {
  switch (item.type) {
    case "user_message":
      // Ganger's own notes to the agent, such as failed checks, are not the user's words.
      return item.text.trimStart().startsWith(SYSTEM_NOTE_PREFIX)
        ? null
        : { kind: "user", text: item.text };
    case "assistant_message":
      return { kind: "text", text: item.text };
    case "error":
    case "notification":
      return { kind: "note", text: item.message };
    default:
      return null;
  }
}

/** A job's chat for a phone: what was said, and each run of tool calls as one entry. */
export function chatEntries(rows: readonly ChatRow[], cwd: string): PhoneChatEntry[] {
  const entries: PhoneChatEntry[] = [];
  let tools: PhoneTool[] | null = null;
  for (const { item, seqStart, timestamp } of rows) {
    const base = { key: `e${seqStart}`, at: timestamp };
    if (item.type === "tool_call") {
      if (!tools || tools.length >= TOOLS_PER_ENTRY) {
        tools = [];
        entries.push({ ...base, kind: "tools", tools });
      }
      tools.push(toolOf(item, cwd));
      continue;
    }
    const words = wordsOf(item);
    if (!words?.text?.trim()) continue;
    tools = null;
    entries.push({ ...base, kind: words.kind, text: clip(words.text, TEXT_LIMIT) });
  }
  return entries;
}
