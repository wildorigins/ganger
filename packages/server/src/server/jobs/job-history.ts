import type { AgentSnapshotPayload } from "@ganger/protocol/messages";
import { isChatAgent } from "@ganger/protocol/agent-labels";
import type { AgentTimelineItem } from "../agent/agent-sdk-types.js";
import { agentRole } from "../settings-pages/mcp-servers.js";
import type { JobHistoryEntry, JobOutcome, JobOutcomeFilter } from "@ganger/protocol/jobs-messages";
import type { JobChatEntry, JobRecord, SettledJobOutcome } from "./job-records.js";
import { JOB_LABELS } from "@ganger/protocol/jobs";

const SNIPPET_RADIUS = 60;
export const SYSTEM_NOTE_PREFIX = "<ganger-system>";
const LIMIT_ERROR =
  /\b(usage|rate|token|context|quota|plan)\b.{0,40}\blimit|limit.{0,20}\b(reached|exceeded|hit)\b|quota|too many requests|\b429\b/i;

/** Planners and reviewers serve a job, and a chat is only a conversation; none of them is a job. */
export function isJobAgent(agent: Pick<AgentSnapshotPayload, "labels" | "internal">): boolean {
  return !agent.internal && !isChatAgent(agent.labels) && agentRole(agent.labels) === "worker";
}

/** A conversation the user has open, which a phone shows beside the jobs. */
export function isOpenChat(
  agent: Pick<AgentSnapshotPayload, "labels" | "internal" | "archivedAt">,
): boolean {
  return (
    !agent.archivedAt &&
    !agent.internal &&
    isChatAgent(agent.labels) &&
    agentRole(agent.labels) === "worker"
  );
}

/** The chat and the files an agent touched, read from its timeline. */
export function readTimeline(items: readonly AgentTimelineItem[]): {
  chat: JobChatEntry[];
  files: string[];
} {
  const chat: JobChatEntry[] = [];
  const files: string[] = [];
  for (const item of items) {
    if (item.type === "user_message" || item.type === "assistant_message") {
      const text = item.text.trim();
      // Ganger's own notes to the agent, such as failed checks, are not the user's words.
      if (text.startsWith(SYSTEM_NOTE_PREFIX)) continue;
      if (text) chat.push({ role: item.type === "user_message" ? "user" : "assistant", text });
      continue;
    }
    if (item.type !== "tool_call" || item.status === "failed") continue;
    const detail = item.detail;
    if (detail.type === "edit" || detail.type === "write") files.push(detail.filePath);
  }
  return { chat, files };
}

export function isLimitError(message: string | null | undefined): boolean {
  return Boolean(message && LIMIT_ERROR.test(message));
}

/**
 * How a job ended. A merge wins over everything, because the work landed whatever happened
 * after. `merged` is null when the job worked in the project's own folder, where there is no
 * branch to merge.
 */
export function settleOutcome(input: {
  record: Pick<JobRecord, "lastTurn" | "lastError" | "changes" | "userMessages">;
  merged: boolean | null;
}): SettledJobOutcome {
  const { record, merged } = input;
  if (merged === true) {
    return record.userMessages > 1 ? "merged_after_changes" : "merged";
  }
  if (record.lastTurn === "failed") {
    return isLimitError(record.lastError) ? "stopped_at_limit" : "stopped";
  }
  if (record.lastTurn === "canceled") return "stopped";
  if (merged === null) return "finished";
  const changed = (record.changes?.added ?? 0) + (record.changes?.removed ?? 0);
  return changed > 0 ? "not_kept" : "thrown_away";
}

/** Where an open job stands, the same way the Board sorts it into a column. */
export function liveOutcome(
  agent: Pick<
    AgentSnapshotPayload,
    "status" | "pendingPermissions" | "attentionReason" | "lastError"
  >,
  record: Pick<JobRecord, "lastTurn" | "lastError"> | null,
): JobOutcome {
  if (agent.pendingPermissions.length > 0 || agent.attentionReason === "permission") {
    return "needs_you";
  }
  if (agent.status === "error" || agent.attentionReason === "error") {
    return isLimitError(agent.lastError ?? record?.lastError) ? "stopped_at_limit" : "needs_you";
  }
  if (agent.status === "running" || agent.status === "initializing") return "working";
  return "review";
}

const FILTER_OUTCOMES: Record<Exclude<JobOutcomeFilter, "all">, readonly JobOutcome[]> = {
  merged: ["merged", "merged_after_changes"],
  not_kept: ["not_kept", "thrown_away"],
  stopped: ["stopped", "stopped_at_limit"],
};

export function matchesOutcomeFilter(outcome: JobOutcome, filter: JobOutcomeFilter): boolean {
  return filter === "all" || FILTER_OUTCOMES[filter].includes(outcome);
}

function normalize(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ");
}

/** Every word of the query, in any order, so "login flaky" finds "the flaky login test". */
function queryWords(query: string): string[] {
  return normalize(query)
    .split(" ")
    .map((word) => word.trim())
    .filter(Boolean);
}

function containsAll(haystack: string, words: readonly string[]): boolean {
  return words.every((word) => haystack.includes(word));
}

function snippetAround(text: string, word: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const at = flat.toLowerCase().indexOf(word);
  if (at === -1) return flat.slice(0, SNIPPET_RADIUS * 2);
  const start = Math.max(0, at - SNIPPET_RADIUS);
  const end = Math.min(flat.length, at + word.length + SNIPPET_RADIUS);
  return `${start > 0 ? "..." : ""}${flat.slice(start, end)}${end < flat.length ? "..." : ""}`;
}

export interface JobSearchMatch {
  matchedIn: JobHistoryEntry["matchedIn"];
  snippet: string | null;
}

/**
 * Searches the job's title, its chat and the files it changed. A job matches when all the words
 * are in one of the three, so a word from the title and another from a file do not combine.
 */
export function searchJob(
  query: string,
  input: { title: string | null; projectName: string | null; record: JobRecord | null },
): JobSearchMatch | null {
  const words = queryWords(query);
  if (words.length === 0) return { matchedIn: [], snippet: null };
  const matchedIn: JobHistoryEntry["matchedIn"] = [];
  let snippet: string | null = null;

  const title = normalize(`${input.title ?? ""} ${input.projectName ?? ""}`);
  if (containsAll(title, words)) matchedIn.push("title");

  const chat = input.record?.chat ?? [];
  const chatText = normalize(chat.map((entry) => entry.text).join(" "));
  if (containsAll(chatText, words)) {
    matchedIn.push("chat");
    const hit = chat.find((entry) => normalize(entry.text).includes(words[0]!));
    if (hit) snippet = snippetAround(hit.text, words[0]!);
  }

  const files = input.record?.files ?? [];
  const fileHit = files.find((file) => containsAll(normalize(file), words));
  if (fileHit) {
    matchedIn.push("changes");
    snippet ??= fileHit;
  }

  return matchedIn.length > 0 ? { matchedIn, snippet } : null;
}

function finishedAt(agent: AgentSnapshotPayload): string {
  return agent.archivedAt ?? agent.attentionTimestamp ?? agent.updatedAt;
}

export function buildJobHistory(input: {
  agents: readonly AgentSnapshotPayload[];
  records: ReadonlyMap<string, JobRecord>;
  projectNameFor: (agent: AgentSnapshotPayload) => string | null;
  query?: string;
  outcome?: JobOutcomeFilter;
  limit?: number;
}): JobHistoryEntry[] {
  const filter = input.outcome ?? "all";
  const query = input.query?.trim() ?? "";
  const entries: JobHistoryEntry[] = [];
  for (const agent of input.agents) {
    if (!isJobAgent(agent)) continue;
    const record = input.records.get(agent.id) ?? null;
    const outcome = jobOutcome(agent, record);
    if (!matchesOutcomeFilter(outcome, filter)) continue;
    const projectName = input.projectNameFor(agent);
    const match = query ? searchJob(query, { title: agent.title, projectName, record }) : null;
    if (query && !match) continue;
    entries.push(toEntry({ agent, record, outcome, projectName, match }));
  }
  entries.sort((a, b) => Date.parse(b.finishedAt) - Date.parse(a.finishedAt));
  return input.limit ? entries.slice(0, input.limit) : entries;
}

function jobOutcome(agent: AgentSnapshotPayload, record: JobRecord | null): JobOutcome {
  if (!agent.archivedAt) return liveOutcome(agent, record);
  return record?.outcome ?? settleOutcome({ record: record ?? NO_RECORD, merged: null });
}

function readAttemptLetter(labels: Record<string, string> | undefined): "A" | "B" | null {
  const letter = labels?.[JOB_LABELS.attempt];
  return labels?.[JOB_LABELS.attemptGroup] && (letter === "A" || letter === "B") ? letter : null;
}

function toEntry(input: {
  agent: AgentSnapshotPayload;
  record: JobRecord | null;
  outcome: JobOutcome;
  projectName: string | null;
  match: JobSearchMatch | null;
}): JobHistoryEntry {
  const { agent, record, match } = input;
  return {
    agentId: agent.id,
    title: agent.title,
    provider: agent.provider,
    model: agent.runtimeInfo?.model ?? agent.model,
    projectName: input.projectName,
    cwd: agent.cwd,
    createdAt: agent.createdAt,
    finishedAt: finishedAt(agent),
    archived: Boolean(agent.archivedAt),
    outcome: input.outcome,
    changes: record?.changes ?? null,
    tokens: record && record.tokens > 0 ? record.tokens : null,
    matchedIn: match?.matchedIn ?? [],
    snippet: match?.snippet ?? null,
    attempt: readAttemptLetter(agent.labels),
  };
}

const NO_RECORD = {
  lastTurn: null,
  lastError: null,
  changes: null,
  userMessages: 0,
} satisfies Pick<JobRecord, "lastTurn" | "lastError" | "changes" | "userMessages">;
