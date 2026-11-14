import type { AgentTimelineItem } from "@ganger/protocol/agent-types";
import type { ParsedDiffFile } from "@ganger/protocol/messages";
import { isTestCommand } from "@/board/job-activity";
import { buildNumberedDiffHunks } from "@/utils/diff-layout";

export type ReviewSide = "old" | "new";

export interface ReviewLineRow {
  kind: "line";
  key: string;
  type: "add" | "remove" | "context";
  oldLineNumber: number | null;
  newLineNumber: number | null;
  content: string;
  /** Where a comment on this line is kept: the new side, or the old one for a removed line. */
  side: ReviewSide;
  lineNumber: number;
}

export interface ReviewHunkRow {
  kind: "hunk";
  key: string;
  label: string;
}

export type ReviewRow = ReviewLineRow | ReviewHunkRow;

export interface DiffTotals {
  files: number;
  additions: number;
  deletions: number;
}

export function diffTotals(files: readonly ParsedDiffFile[]): DiffTotals {
  return files.reduce<DiffTotals>(
    (totals, file) => ({
      files: totals.files + 1,
      additions: totals.additions + file.additions,
      deletions: totals.deletions + file.deletions,
    }),
    { files: 0, additions: 0, deletions: 0 },
  );
}

export function fileName(path: string): string {
  return path.split("/").findLast(Boolean) ?? path;
}

/**
 * What a hunk header says about where it is: the function git found above it, by name when it
 * has one ("@@ -31,4 +31,4 @@ export function formatPrice(" reads "formatPrice").
 */
export function hunkLabel(header: string): string {
  const context = header.replace(/^@@[^@]*@@/, "").trim();
  if (!context) return "";
  const named = context.match(/([A-Za-z_$][\w$]*)\s*(?:=\s*(?:async\s*)?)?\(/);
  return named?.[1] ?? context;
}

function rowFromLine(input: {
  key: string;
  type: "add" | "remove" | "context";
  oldLineNumber: number | null;
  newLineNumber: number | null;
  content: string;
}): ReviewLineRow | null {
  const onNew = input.newLineNumber !== null;
  const lineNumber = onNew ? input.newLineNumber : input.oldLineNumber;
  if (lineNumber === null) return null;
  return { kind: "line", ...input, side: onNew ? "new" : "old", lineNumber };
}

/** The changed lines with their context, a marked break between hunks. */
export function buildChangeRows(file: ParsedDiffFile): ReviewRow[] {
  const rows: ReviewRow[] = [];
  for (const hunk of buildNumberedDiffHunks(file)) {
    if (hunk.hunkIndex > 0) {
      rows.push({
        kind: "hunk",
        key: `${file.path}:hunk:${hunk.hunkIndex}`,
        label: hunkLabel(hunk.hunkHeader),
      });
    }
    for (const line of hunk.lines) {
      if (line.line.type === "header") continue;
      const row = rowFromLine({
        key: line.key,
        type: line.line.type,
        oldLineNumber: line.oldLineNumber,
        newLineNumber: line.newLineNumber,
        content: line.line.content,
      });
      if (row) rows.push(row);
    }
  }
  return rows;
}

/**
 * The whole new file with the removed lines put back where they were, so a reviewer reads the
 * change in place. Line numbers outside the hunks follow from the offset the hunks before add.
 */
export function buildWholeFileRows(file: ParsedDiffFile, content: string): ReviewRow[] {
  const lines = content.split("\n");
  if (lines.at(-1) === "") lines.pop();
  const changed = buildChangeRows(file).filter((row): row is ReviewLineRow => row.kind === "line");
  const rows: ReviewRow[] = [];
  let newLine = 1;
  let offset = 0;
  let cursor = 0;
  const pushContext = (untilNewLine: number) => {
    while (newLine < untilNewLine && newLine <= lines.length) {
      rows.push({
        kind: "line",
        key: `${file.path}:whole:${newLine}`,
        type: "context",
        oldLineNumber: newLine - offset,
        newLineNumber: newLine,
        content: lines[newLine - 1] ?? "",
        side: "new",
        lineNumber: newLine,
      });
      newLine += 1;
    }
  };
  while (cursor < changed.length) {
    const row = changed[cursor];
    pushContext(row.newLineNumber ?? (row.oldLineNumber ?? 0) + offset);
    rows.push(row);
    if (row.type === "add") offset += 1;
    if (row.type === "remove") offset -= 1;
    if (row.newLineNumber !== null) newLine = row.newLineNumber + 1;
    cursor += 1;
  }
  pushContext(lines.length + 1);
  return rows;
}

export type ReviewCheckKind = "tests" | "types" | "lint";
export type ReviewCheckState = "passed" | "failed" | "running";

export interface ReviewCheck {
  /** A check the agent ran itself, or one from the project's own list under Project setup. */
  kind: ReviewCheckKind | "project";
  /** The project check's name, as Project setup shows it. */
  name?: string;
  state: ReviewCheckState;
  /** How many tests passed, when the runner said. */
  passed: number | null;
}

/** The label the daemon keeps each project check's latest result in, as JSON. */
export const CHECKS_RESULTS_LABEL = "ganger-checks-results";

/**
 * The project's checks as Ganger last ran them on the job, in their order. Null when Ganger has not
 * run any, so the screen falls back to the checks the agent ran itself.
 */
export function readProjectCheckResults(
  labels: Record<string, string> | undefined,
): ReviewCheck[] | null {
  const raw = labels?.[CHECKS_RESULTS_LABEL];
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  const checks: ReviewCheck[] = [];
  for (const entry of parsed) {
    if (!entry || typeof entry !== "object") continue;
    const { name, state, passed } = entry as Record<string, unknown>;
    if (typeof name !== "string" || !name.trim()) continue;
    if (state !== "passed" && state !== "failed" && state !== "running") continue;
    checks.push({
      kind: "project",
      name,
      state,
      passed: typeof passed === "number" && Number.isFinite(passed) ? passed : null,
    });
  }
  return checks.length > 0 ? checks : null;
}

const TYPES_COMMAND =
  /(^|[\s;&|(])(tsc|tsgo|vue-tsc|mypy|pyright|flow|(npm|pnpm|yarn|bun)( run)? (typecheck|type-check|types|check-types)(:\S+)?|cargo check|go vet)(\s|$|;|&)/;
const LINT_COMMAND =
  /(^|[\s;&|(])(eslint|oxlint|biome (lint|check)|ruff( check)?|flake8|pylint|rubocop|golangci-lint|clippy|cargo clippy|stylelint|(npm|pnpm|yarn|bun)( run)? lint(:\S+)?)(\s|$|;|&)/;

export function classifyCheckCommand(command: string): ReviewCheckKind | null {
  const trimmed = command.trim();
  if (isTestCommand(trimmed)) return "tests";
  if (TYPES_COMMAND.test(trimmed)) return "types";
  if (LINT_COMMAND.test(trimmed)) return "lint";
  return null;
}

/** The number a test runner printed as passed: vitest, jest, pytest, mocha, cargo and go. */
export function parsePassedCount(output: string | undefined): number | null {
  if (!output) return null;
  const matches = [...output.matchAll(/(\d+)\s+(?:passed|passing)\b/gi)];
  const last = matches.at(-1);
  return last ? Number(last[1]) : null;
}

/**
 * The last run of each check the agent made, newest first in the timeline. A check is reported
 * only when its command finished with a known exit status, or is still running.
 */
export function buildReviewChecks(items: readonly AgentTimelineItem[]): ReviewCheck[] {
  const found = new Map<ReviewCheckKind, ReviewCheck>();
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (item.type !== "tool_call" || item.detail.type !== "shell") continue;
    const kind = classifyCheckCommand(item.detail.command);
    if (!kind || found.has(kind)) continue;
    if (item.status === "running") {
      found.set(kind, { kind, state: "running", passed: null });
      continue;
    }
    if (typeof item.detail.exitCode !== "number") continue;
    const passed = item.detail.exitCode === 0;
    found.set(kind, {
      kind,
      state: passed ? "passed" : "failed",
      passed: kind === "tests" && passed ? parsePassedCount(item.detail.output) : null,
    });
  }
  const order: ReviewCheckKind[] = ["tests", "types", "lint"];
  return order.flatMap((kind) => {
    const check = found.get(kind);
    return check ? [check] : [];
  });
}

/** An assistant message as plain prose: no markdown markers, one line per paragraph. */
export function plainSummary(markdown: string | null | undefined): string {
  if (!markdown) return "";
  return (
    markdown
      .replace(/\r\n/g, "\n")
      .replace(/^\s*(```|~~~)[^\n]*$/gm, "")
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/^\s{0,3}#{1,6}\s+/gm, "")
      .replace(/^\s{0,3}>+\s?/gm, "")
      .replace(/^\s{0,3}(?:[*+-]|\d+\.)\s+/gm, "")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/__([^_]+)__/g, "$1")
      .replace(/\*([^*\n]+)\*/g, "$1")
      // Underscores only mark emphasis at word edges; snake_case names keep theirs.
      .replace(/(^|[\s(])_([^_\n]+)_(?=$|[\s).,;:!?])/gm, "$1$2")
      .replace(/[ \t]+/g, " ")
      .replace(/\n{2,}/g, "\n")
      .trim()
  );
}

/** The first sentence of a reviewer's verdict, for the one line the checks box gives it. */
export function firstSentence(text: string): string {
  const plain = plainSummary(text).split("\n")[0] ?? "";
  const sentence = (plain.match(/^.*?[.!?](\s|$)/)?.[0] ?? plain).trim().replace(/[.!]$/, "");
  // It follows a colon, so it reads in lower case unless it starts with a name or an acronym.
  return /^[A-Z][a-z]/.test(sentence) ? sentence[0].toLowerCase() + sentence.slice(1) : sentence;
}

export function latestAssistantText(items: readonly AgentTimelineItem[]): string | null {
  const chunks: string[] = [];
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (item.type !== "assistant_message") {
      if (chunks.length > 0) break;
      continue;
    }
    chunks.push(item.text);
  }
  return chunks.length > 0 ? chunks.toReversed().join("") : null;
}

const REVIEWER_TITLE = /\breview/i;

/** The agent a job started to review its work: its newest child whose title says so. */
export function findReviewer<
  T extends { parentAgentId: string | null; title: string | null; createdAt: Date },
>(agents: Iterable<T>, jobAgentId: string): T | null {
  let reviewer: T | null = null;
  for (const agent of agents) {
    if (agent.parentAgentId !== jobAgentId || !REVIEWER_TITLE.test(agent.title ?? "")) continue;
    if (!reviewer || agent.createdAt > reviewer.createdAt) reviewer = agent;
  }
  return reviewer;
}
