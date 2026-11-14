import { useEffect } from "react";
import type { DaemonClient } from "@ganger/client/internal/daemon-client";
import type { AggregatedAgent } from "@/hooks/use-aggregated-agents";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { boardColumnForAgent, PLAN_LABELS } from "@/board/board-model";
import { usePlannedJobsStore, type WaitingJob } from "@/board/planned-jobs-store";

export interface JobStartRequest {
  id: string;
  planId: string;
  planTitle: string;
  title: string;
  prompt: string;
  provider: string;
  part: number;
  parts: number;
  after: number[];
  projectId: string;
  repoRoot: string;
  ownWorkspace: boolean;
  reviewer?: string;
}

function slugify(text: string): string {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return slug || "job";
}

export function buildJobLabels(job: JobStartRequest): Record<string, string> {
  return {
    [PLAN_LABELS.plan]: job.planId,
    [PLAN_LABELS.planTitle]: job.planTitle,
    [PLAN_LABELS.part]: String(job.part),
    [PLAN_LABELS.parts]: String(job.parts),
    ...(job.after.length > 0 ? { [PLAN_LABELS.after]: job.after.join(",") } : {}),
    ...(job.reviewer ? { [PLAN_LABELS.reviewer]: job.reviewer } : {}),
  };
}

export async function startJob(client: DaemonClient, job: JobStartRequest) {
  const payload = await client.createWorkspace({
    idempotencyKey: job.id,
    title: job.title,
    source: job.ownWorkspace
      ? {
          kind: "worktree",
          cwd: job.repoRoot,
          projectId: job.projectId,
          worktreeSlug: `${slugify(job.title)}-${job.id.slice(0, 6)}`,
        }
      : { kind: "directory", path: job.repoRoot, projectId: job.projectId },
    agent: {
      provider: job.provider,
      cwd: job.repoRoot,
      title: job.title,
      initialPrompt: job.prompt,
      labels: buildJobLabels(job),
    },
  });
  if (payload.error) throw new Error(payload.error);
  return payload;
}

/** Parts of a plan whose jobs have finished, keyed by plan id. */
export function finishedPartsByPlan(agents: readonly AggregatedAgent[]): Map<string, Set<number>> {
  const finished = new Map<string, Set<number>>();
  for (const agent of agents) {
    const planId = agent.labels?.[PLAN_LABELS.plan];
    const part = Number(agent.labels?.[PLAN_LABELS.part]);
    if (!planId || !Number.isInteger(part)) continue;
    if (!agent.archivedAt && boardColumnForAgent(agent).column !== "review") continue;
    const parts = finished.get(planId) ?? new Set<number>();
    parts.add(part);
    finished.set(planId, parts);
  }
  return finished;
}

/** How many jobs run at once before the rest wait their turn. */
export const JOB_SLOTS = 3;

export function readyWaitingJobs(
  jobs: readonly WaitingJob[],
  agents: readonly AggregatedAgent[],
): WaitingJob[] {
  const finished = finishedPartsByPlan(agents);
  let running = agents.filter(
    (agent) => !agent.archivedAt && boardColumnForAgent(agent).column === "working",
  ).length;
  const ready: WaitingJob[] = [];
  for (const job of jobs) {
    if (!job.after.every((part) => finished.get(job.planId)?.has(part))) continue;
    if (!job.ignoreSlots && running >= JOB_SLOTS) continue;
    running += 1;
    ready.push(job);
  }
  return ready;
}

const starting = new Set<string>();

/** Starts each waiting job once every part it waits for has finished. */
export function useWaitingJobRunner(agents: readonly AggregatedAgent[]): void {
  const jobs = usePlannedJobsStore((state) => state.jobs);
  const removeJob = usePlannedJobsStore((state) => state.removeJob);
  useEffect(() => {
    for (const job of readyWaitingJobs(jobs, agents)) {
      if (starting.has(job.id)) continue;
      const client = getHostRuntimeStore().getClient(job.serverId);
      if (!client) continue;
      starting.add(job.id);
      void startJob(client, job)
        .then(() => removeJob(job.id))
        .catch((error) => console.warn("[Board] A waiting job did not start", error))
        .finally(() => starting.delete(job.id));
    }
  }, [agents, jobs, removeJob]);
}
