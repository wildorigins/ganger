import { ForgeSearchItemSchema, type ForgeSearchItem } from "@ganger/protocol/messages";

/** Labels a job started from an issue carries, so it can link back to it. */
export const ISSUE_LABEL = "ganger-issue";
export const ISSUE_URL_LABEL = "ganger-issue-url";

export type IssuesAuthState =
  | "authenticated"
  | "unauthenticated"
  | "cli_missing"
  | "no_remote"
  | "error";

export interface OpenIssue {
  number: number;
  title: string;
  url: string;
  body: string;
  labels: string[];
}

/** The open issues in a forge search reply, newest number first. */
export function readOpenIssues(items: readonly unknown[]): OpenIssue[] {
  const issues: OpenIssue[] = [];
  for (const raw of items) {
    const parsed = ForgeSearchItemSchema.safeParse(raw);
    if (!parsed.success) continue;
    const item: ForgeSearchItem = parsed.data;
    if (item.kind !== "issue" || item.state.toLowerCase() !== "open") continue;
    issues.push({
      number: item.number,
      title: item.title,
      url: item.url,
      body: item.body ?? "",
      labels: item.labels,
    });
  }
  return issues.sort((a, b) => b.number - a.number);
}

export function readAuthState(value: unknown): IssuesAuthState {
  switch (value) {
    case "authenticated":
    case "unauthenticated":
    case "cli_missing":
    case "no_remote":
      return value;
    default:
      return value === undefined ? "authenticated" : "error";
  }
}

/** Matches the number, with or without #, or every word in the title and labels. */
export function filterIssues(issues: readonly OpenIssue[], query: string): OpenIssue[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...issues];
  return issues.filter((issue) => {
    const text =
      `#${issue.number} ${issue.number} ${issue.title} ${issue.labels.join(" ")}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

/** The brief for a job started from one issue: its title, where it lives, and its text. */
export function issueJobPrompt(input: {
  issue: OpenIssue;
  repo: string;
  closeWithPullRequest: boolean;
}): string {
  const { issue } = input;
  const parts = [
    issue.title,
    `GitHub issue #${issue.number} in ${input.repo}: ${issue.url}`,
    issue.body.trim(),
  ];
  if (input.closeWithPullRequest) {
    parts.push(
      `When you open a pull request for this, put "Closes #${issue.number}" in its description, so merging it closes the issue.`,
    );
  }
  return parts.filter(Boolean).join("\n\n");
}

/** One goal for the planner from several related issues. */
export function plannerGoal(input: {
  issues: readonly OpenIssue[];
  repo: string;
  closeWithPullRequest: boolean;
}): string {
  const lines = [`Work through these GitHub issues in ${input.repo}:`];
  for (const issue of input.issues) {
    const body = issue.body.trim().replace(/\s+/g, " ");
    lines.push(
      "",
      `#${issue.number} ${issue.title}`,
      issue.url,
      body.length > 600 ? `${body.slice(0, 600)}...` : body,
    );
  }
  if (input.closeWithPullRequest) {
    const refs = input.issues.map((issue) => `Closes #${issue.number}`).join(", ");
    lines.push("", `Each pull request should say which of these it closes (${refs}).`);
  }
  return lines
    .filter((line, index) => line !== "" || lines[index - 1] !== "")
    .join("\n")
    .trim();
}

export function issueLabels(issue: OpenIssue, repo: string): Record<string, string> {
  return { [ISSUE_LABEL]: `${repo}#${issue.number}`, [ISSUE_URL_LABEL]: issue.url };
}
