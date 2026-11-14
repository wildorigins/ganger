import type { AgentTimelineItem } from "@ganger/protocol/agent-types";
import { JOB_LABELS } from "@ganger/protocol/jobs";
import { isTestCommand } from "@/board/job-activity";
import { readTestCounts } from "@/board/job-timeline";

export type AttemptLetter = "A" | "B";

const EXCERPT_LINES = 6;

export interface DiffFileLike {
  path: string;
  additions: number;
  deletions: number;
  hunks: { lines: { type: "add" | "remove" | "context" | "header"; content: string }[] }[];
}

export interface AttemptFacts {
  summary: string | null;
  filesChanged: number;
  added: number;
  removed: number;
  tests: { passed: number; failed: number } | null;
  excerpt: string | null;
}

/** Which attempt an agent is, from its labels; a kept attempt is a plain job again. */
export function readAttempt(
  labels: Record<string, string> | undefined,
): { group: string; letter: AttemptLetter } | null {
  const group = labels?.[JOB_LABELS.attemptGroup];
  const letter = labels?.[JOB_LABELS.attempt];
  if (!group || (letter !== "A" && letter !== "B")) return null;
  return { group, letter };
}

/** The first paragraph of the agent's last message: what it says it did. */
export function summariseAttempt(items: readonly AgentTimelineItem[]): string | null {
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (item?.type !== "assistant_message") continue;
    const paragraph = item.text
      .trim()
      .split(/\n\s*\n/)[0]
      ?.replace(/[*_`#>]/g, "")
      .trim();
    if (paragraph) return paragraph;
  }
  return null;
}

/** The latest test run in the attempt and its counts, when its runner printed them. */
export function readAttemptTests(
  items: readonly AgentTimelineItem[],
): { passed: number; failed: number } | null {
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (item?.type !== "tool_call" || item.detail.type !== "shell") continue;
    if (!isTestCommand(item.detail.command)) continue;
    const counts = readTestCounts(item.detail.output);
    if (counts.passed === null && counts.failed === null) return null;
    return { passed: counts.passed ?? 0, failed: counts.failed ?? 0 };
  }
  return null;
}

/** A few added lines from the file the attempt changed most, to show the shape of its fix. */
export function excerptFromDiff(files: readonly DiffFileLike[]): string | null {
  const biggest = [...files].sort(
    (a, b) => b.additions + b.deletions - (a.additions + a.deletions),
  )[0];
  if (!biggest) return null;
  for (const hunk of biggest.hunks) {
    const added: string[] = [];
    for (const line of hunk.lines) {
      if (line.type === "add") added.push(line.content.replace(/\s+$/, ""));
      else if (added.length > 0) break;
      if (added.length === EXCERPT_LINES) break;
    }
    if (added.some((line) => line.trim())) return added.join("\n");
  }
  return null;
}

export function buildAttemptFacts(input: {
  files: readonly DiffFileLike[];
  items: readonly AgentTimelineItem[];
}): AttemptFacts {
  return {
    summary: summariseAttempt(input.items),
    filesChanged: input.files.length,
    added: input.files.reduce((sum, file) => sum + file.additions, 0),
    removed: input.files.reduce((sum, file) => sum + file.deletions, 0),
    tests: readAttemptTests(input.items),
    excerpt: excerptFromDiff(input.files),
  };
}

/** The attempt to suggest keeping: fewer failing tests, then more passing, then the first. */
export function suggestAttempt(
  facts: Partial<Record<AttemptLetter, AttemptFacts>>,
): AttemptLetter | null {
  const a = facts.A?.tests;
  const b = facts.B?.tests;
  if (!a || !b) return null;
  if (a.failed !== b.failed) return a.failed < b.failed ? "A" : "B";
  if (a.passed !== b.passed) return a.passed > b.passed ? "A" : "B";
  return null;
}
