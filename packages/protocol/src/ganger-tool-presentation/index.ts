import type { ToolCallDetail } from "../agent-types.js";
import { getGangerToolLeafName, isGangerToolName } from "../tool-name-normalization.js";
import { getGangerToolEntry, GANGER_TOOL_CATALOG, type GangerToolName } from "./catalog.js";
import { toSummaryText } from "./summary-text.js";

export { buildAgentMessageDisplay, type AgentMessageDisplay } from "./agent-message.js";
export {
  buildGangerToolDetailSections,
  type GangerToolDetailField,
  type GangerToolDetailSection,
} from "./detail-sections.js";
export { MAX_SUMMARY_CHARS } from "./summary-text.js";
export type { GangerToolName };

export interface GangerToolDisplayInput {
  toolName: string;
  detail: ToolCallDetail;
  /** Title of the agent named by the call's `agentId`, when the caller knows it. */
  targetAgentTitle?: string;
}

export interface GangerToolDisplay {
  displayName: string;
  summary?: string;
}

export const GANGER_TOOL_NAMES = Object.keys(GANGER_TOOL_CATALOG) as readonly GangerToolName[];

/** Returns null for tools outside the Ganger namespace. */
export function buildGangerToolDisplay(input: GangerToolDisplayInput): GangerToolDisplay | null {
  // Canonical details own internal lifecycle rows such as worktree setup.
  if (input.detail.type !== "unknown") return null;
  const leafName = gangerLeafName(input.toolName);
  if (!leafName) return null;
  const entry = getGangerToolEntry(leafName);
  if (!entry) return { displayName: humanizeLeafName(leafName) };

  const toolInput = readToolInput(input.detail);
  const targetAgent = input.targetAgentTitle ?? readString(toolInput.agentId);
  const summary = formatContext(entry.context?.(toolInput, targetAgent));
  return { displayName: entry.label, ...(summary ? { summary } : {}) };
}

/** A semantic action label for summaries, sharing the tool presentation catalog. */
export function getGangerToolActionLabel(toolName: string): string | null {
  const leafName = gangerLeafName(toolName);
  if (!leafName) return null;
  return getGangerToolEntry(leafName)?.completedLabel ?? humanizeLeafName(leafName);
}

/** The agent a Ganger call acts on, so callers can resolve its title. */
export function getGangerToolTargetAgentId(
  toolName: string,
  detail: ToolCallDetail | undefined,
): string | null {
  if (!detail || !gangerLeafName(toolName)) return null;
  return readString(readToolInput(detail).agentId) ?? null;
}

function gangerLeafName(toolName: string): string | null {
  if (isGangerToolName(toolName)) return getGangerToolLeafName(toolName);
  const normalized = toolName.trim().toLowerCase();
  return normalized.startsWith("ganger_") && !normalized.startsWith("ganger__")
    ? normalized.slice("ganger_".length)
    : null;
}

function readToolInput(detail: ToolCallDetail): Readonly<Record<string, unknown>> {
  if (detail.type !== "unknown") return {};
  const value = detail.input;
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function readString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function formatContext(value: unknown): string | undefined {
  if (typeof value === "string") return toSummaryText(value);
  if (typeof value === "number") return String(value);
  if (Array.isArray(value)) {
    const [first, ...rest] = value;
    const head = typeof first === "string" ? toSummaryText(first) : undefined;
    if (!head) return undefined;
    return rest.length > 0 ? `${head} +${rest.length}` : head;
  }
  return undefined;
}

function humanizeLeafName(leafName: string): string {
  const sentence = leafName
    .replace(/[._-]+/g, " ")
    .trim()
    .toLowerCase();
  return `${sentence[0]?.toUpperCase() ?? ""}${sentence.slice(1)}`;
}
