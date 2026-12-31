import { PLANNER_LABEL } from "./board.js";
import { buildPlanningPrompt, parsePlan, type PlanDraft } from "./planned-jobs.js";

const PLANNING_TIMEOUT_MS = 5 * 60_000;

export interface PlanningClient {
  createAgent(options: {
    provider: string;
    cwd: string;
    title: string;
    initialPrompt: string;
    labels: Record<string, string>;
  }): Promise<{ id: string }>;
  waitForFinish(agentId: string, timeoutMs: number): Promise<{ lastMessage: string | null }>;
  archiveAgent(agentId: string): Promise<unknown>;
}

/** Asks an agent in the project to split the goal, then archives that agent. */
export async function runPlanner(
  client: PlanningClient,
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
