import { z } from "zod";
import type { DaemonClient } from "@ganger/client/internal/daemon-client";

/** Marks the short-lived agent that writes a plan, so the board leaves it out. */
export const PLANNER_LABEL = "ganger-planner";

export interface PlanDraftJob {
  key: string;
  title: string;
  description: string;
  after: number[];
  provider: string;
}

export interface PlanDraft {
  title: string;
  jobs: PlanDraftJob[];
}

const PlanSchema = z.object({
  title: z.string().min(1),
  jobs: z
    .array(
      z.object({
        title: z.string().min(1),
        description: z.string().default(""),
        after: z.array(z.number().int().positive()).default([]),
      }),
    )
    .min(1),
});

let nextJobKey = 1;
export function newJobKey(): string {
  nextJobKey += 1;
  return `job-${Date.now().toString(36)}-${nextJobKey}`;
}

export function buildPlanningPrompt(goal: string): string {
  return [
    "Split this goal into a short list of coding jobs for separate agents to do in this project.",
    "Look at the project first so the jobs fit how it is built. Do not change any files.",
    "Each job should be something one agent can finish and test on its own branch.",
    "Use as few jobs as the goal needs, at most 8. A job may wait for earlier jobs by number.",
    "Reply with only this JSON and nothing else:",
    '{"title": "short name for the whole plan", "jobs": [{"title": "short job name", "description": "one or two plain sentences", "after": [1]}]}',
    "",
    `Goal: ${goal}`,
  ].join("\n");
}

/** Reads the plan out of the planner's reply, which may wrap the JSON in prose or a fence. */
export function parsePlan(text: string | null, provider: string): PlanDraft | null {
  if (!text) return null;
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  const parsed = PlanSchema.safeParse(raw);
  if (!parsed.success) return null;
  const count = parsed.data.jobs.length;
  return {
    title: parsed.data.title.trim(),
    jobs: parsed.data.jobs.map((job, index) => ({
      key: newJobKey(),
      title: job.title.trim(),
      description: job.description.trim(),
      after: [...new Set(job.after.filter((part) => part <= count && part < index + 1))],
      provider,
    })),
  };
}

/** A plan of one job, the goal itself, for when there is no planner reply to use. */
export function singleJobPlan(goal: string, provider: string): PlanDraft {
  const firstLine = goal.split("\n")[0]?.trim() ?? "";
  const title = firstLine.length > 60 ? `${firstLine.slice(0, 57)}...` : firstLine;
  return {
    title: title || "New job",
    jobs: [{ key: newJobKey(), title: title || "New job", description: goal, after: [], provider }],
  };
}

const PLANNING_TIMEOUT_MS = 5 * 60_000;

/** Asks an agent in the project to split the goal, then archives that agent. */
export async function runPlanner(
  client: DaemonClient,
  input: { goal: string; provider: string; jobProvider: string; cwd: string },
): Promise<PlanDraft | null> {
  const agent = await client.createAgent({
    provider: input.provider,
    cwd: input.cwd,
    title: "Planning",
    initialPrompt: buildPlanningPrompt(input.goal),
    labels: { [PLANNER_LABEL]: "1" },
  });
  try {
    const result = await client.waitForFinish(agent.id, PLANNING_TIMEOUT_MS);
    return parsePlan(result.lastMessage, input.jobProvider);
  } finally {
    void client.archiveAgent(agent.id).catch(() => undefined);
  }
}

/** Drops one job and renumbers what the others wait for. */
export function removePlanJob(plan: PlanDraft, index: number): PlanDraft {
  const removed = index + 1;
  const renumber = (part: number) => (part > removed ? part - 1 : part);
  const jobs: PlanDraftJob[] = [];
  plan.jobs.forEach((job, i) => {
    if (i === index) return;
    jobs.push({
      key: job.key,
      title: job.title,
      description: job.description,
      provider: job.provider,
      after: job.after.filter((part) => part !== removed).map(renumber),
    });
  });
  return { title: plan.title, jobs };
}
