import type { DaemonClient } from "@ganger/client/internal/daemon-client";
import { JOB_LABELS } from "@ganger/protocol/jobs";
import type { AgentTimelineItem } from "@ganger/protocol/agent-types";
import type { AttemptLetter } from "@ganger/protocol/board";

/** The agent that makes the second attempt: a different one from the first, when there is one. */
export function pickSecondAttemptProvider(
  first: string,
  available: readonly string[],
  preferred: readonly (string | undefined)[],
): string | null {
  for (const provider of preferred) {
    if (provider && provider !== first && available.includes(provider)) return provider;
  }
  return (
    available.find((provider) => provider !== first) ?? (available.includes(first) ? first : null)
  );
}

/** The labels that make two agents attempts at one job; plan labels carry over to the second. */
export function attemptLabels(input: {
  first: { id: string; labels: Record<string, string> };
  letter: AttemptLetter;
}): Record<string, string> {
  const group = input.first.labels[JOB_LABELS.attemptGroup] ?? input.first.id;
  const carried: Record<string, string> = {};
  for (const [key, value] of Object.entries(input.first.labels)) {
    if (key.startsWith("ganger-") && key !== JOB_LABELS.attempt) carried[key] = value;
  }
  return { ...carried, [JOB_LABELS.attemptGroup]: group, [JOB_LABELS.attempt]: input.letter };
}

/** What the user first asked the job to do, which the second attempt is given too. */
export function firstPrompt(items: readonly AgentTimelineItem[]): string | null {
  const first = items.find((item) => item.type === "user_message");
  return first?.type === "user_message" && first.text.trim() ? first.text : null;
}

function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32) || "job"
  );
}

/**
 * Runs the same job again on another agent in its own branch and folder, and marks both agents
 * as attempts at it so they can be compared side by side.
 */
export async function startSecondAttempt(
  client: DaemonClient,
  input: {
    agent: { id: string; title: string | null; labels: Record<string, string> };
    provider: string;
    projectId: string;
    repoRoot: string;
  },
): Promise<string> {
  const page = await client.fetchAgentTimeline(input.agent.id, {
    direction: "after",
    limit: 20,
    projection: "projected",
  });
  const prompt = firstPrompt(page.entries.map((entry) => entry.item));
  if (!prompt) throw new Error("This job has no request to repeat.");
  const title = input.agent.title?.trim() || "Second attempt";
  const result = await client.createWorkspace({
    idempotencyKey: `attempt-${input.agent.id}`,
    title,
    source: {
      kind: "worktree",
      cwd: input.repoRoot,
      projectId: input.projectId,
      worktreeSlug: `${slugify(title)}-b-${input.agent.id.slice(0, 6)}`,
    },
    agent: {
      provider: input.provider,
      cwd: input.repoRoot,
      title,
      initialPrompt: prompt,
      labels: attemptLabels({ first: input.agent, letter: "B" }),
    },
  });
  if (result.error) throw new Error(result.error);
  // The first job becomes attempt A only once B exists, so a failed start leaves it as it was.
  await client.updateAgent(input.agent.id, {
    labels: attemptLabels({ first: input.agent, letter: "A" }),
  });
  return input.agent.labels[JOB_LABELS.attemptGroup] ?? input.agent.id;
}
