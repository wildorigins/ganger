import type { DaemonClient } from "@ganger/client/internal/daemon-client";
import { PLANNER_LABEL } from "@ganger/protocol/board";
import {
  buildPlanningPrompt,
  parsePlan,
  type PlanDraft,
  type PlanDraftJob,
} from "@ganger/protocol/planned-jobs";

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
