import { isChatAgent } from "@ganger/protocol/agent-labels";
import { useEffect, useMemo } from "react";
import type { TFunction } from "i18next";
import {
  DEFAULT_JOB_DEFAULTS_SETTINGS,
  type JobDefaultsSettings,
} from "@ganger/protocol/settings-pages";
import type { DaemonClient } from "@ganger/client/internal/daemon-client";
import type { AggregatedAgent } from "@/hooks/use-aggregated-agents";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { boardColumnForAgent, PLAN_LABELS, REVIEWER_LABEL } from "@/board/board-model";
import { PLANNER_LABEL } from "@/board/planner";
import { useSettingsPages } from "@/settings-pages/use-settings-pages";
import { usedPercent } from "@/usage/model";
import { useUsageHostReports } from "@/usage/queries";
import type { UsageReportEntry } from "@/usage/types";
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

/** How jobs wait: the slots, and the plan level at which new jobs pause or move agent. */
export interface RunnerPolicy {
  maxRunning: number;
  /** 100 means jobs never pause. */
  pauseAtPercent: number;
  /** The agent jobs move to while their own is paused; null keeps them waiting. */
  fallbackProvider: string | null;
  /** How full the fullest window of a provider's plan is, when its usage is known. */
  planPercent: (provider: string) => number | null;
}

export const DEFAULT_RUNNER_POLICY: RunnerPolicy = {
  maxRunning: DEFAULT_JOB_DEFAULTS_SETTINGS.maxRunningAgents,
  pauseAtPercent: DEFAULT_JOB_DEFAULTS_SETTINGS.pausePlanAtPercent,
  fallbackProvider: DEFAULT_JOB_DEFAULTS_SETTINGS.fallbackProvider,
  planPercent: () => null,
};

function isPaused(policy: RunnerPolicy, provider: string): boolean {
  if (policy.pauseAtPercent >= 100) return false;
  const percent = policy.planPercent(provider);
  return percent !== null && percent >= policy.pauseAtPercent;
}

/** The agent a ready job starts with, or null while it has to wait for its plan. */
export function providerForJob(policy: RunnerPolicy, provider: string): string | null {
  if (!isPaused(policy, provider)) return provider;
  const fallback = policy.fallbackProvider;
  if (fallback && fallback !== provider && !isPaused(policy, fallback)) return fallback;
  return null;
}

/** Jobs counted against the slots: agents working on jobs, not planners or reviewers. */
export function countRunningJobs(agents: readonly AggregatedAgent[]): number {
  return agents.filter(
    (agent) =>
      !agent.archivedAt &&
      !agent.labels?.[PLANNER_LABEL] &&
      !agent.labels?.[REVIEWER_LABEL] &&
      !isChatAgent(agent.labels) &&
      boardColumnForAgent(agent).column === "working",
  ).length;
}

export function readyWaitingJobs(
  jobs: readonly WaitingJob[],
  agents: readonly AggregatedAgent[],
  policy: RunnerPolicy = DEFAULT_RUNNER_POLICY,
): WaitingJob[] {
  const finished = finishedPartsByPlan(agents);
  let running = countRunningJobs(agents);
  const ready: WaitingJob[] = [];
  for (const job of jobs) {
    if (!job.after.every((part) => finished.get(job.planId)?.has(part))) continue;
    if (!job.ignoreSlots && running >= policy.maxRunning) continue;
    const provider = providerForJob(policy, job.provider);
    if (!provider) continue;
    running += 1;
    ready.push(provider === job.provider ? job : { ...job, provider });
  }
  return ready;
}

const starting = new Set<string>();

/** The fullest window of each provider's plan, from the usage reports the user turned on. */
export function planPercentFrom(reports: readonly UsageReportEntry[]) {
  return (provider: string): number | null => {
    let top: number | null = null;
    for (const entry of reports) {
      if (entry.sourceId !== provider || entry.report.status !== "available") continue;
      for (const window of entry.report.windows) {
        const used = usedPercent(window);
        if (used !== null && (top === null || used > top)) top = used;
      }
    }
    return top;
  };
}

/** The runner's policy for a host: its job defaults and its agents' plan usage. */
export function useRunnerPolicy(serverId: string | null): RunnerPolicy {
  const settings = useSettingsPages(serverId ?? "").settings?.jobDefaults ?? null;
  const reports = useUsageHostReports({ serverId, shouldPoll: true });
  return useMemo(
    () => ({
      maxRunning: settings?.maxRunningAgents ?? DEFAULT_RUNNER_POLICY.maxRunning,
      pauseAtPercent: settings?.pausePlanAtPercent ?? DEFAULT_RUNNER_POLICY.pauseAtPercent,
      fallbackProvider: settings
        ? settings.fallbackProvider
        : DEFAULT_RUNNER_POLICY.fallbackProvider,
      planPercent: planPercentFrom(reports),
    }),
    [reports, settings],
  );
}

/**
 * Starts each waiting job once every part it waits for has finished, a slot is free and its
 * agent's plan is under the pause level (or the fallback agent takes it).
 */
export function useWaitingJobRunner(agents: readonly AggregatedAgent[]): void {
  const jobs = usePlannedJobsStore((state) => state.jobs);
  const removeJob = usePlannedJobsStore((state) => state.removeJob);
  const policy = useRunnerPolicy(jobs[0]?.serverId ?? null);
  useEffect(() => {
    for (const job of readyWaitingJobs(jobs, agents, policy)) {
      if (starting.has(job.id)) continue;
      const client = getHostRuntimeStore().getClient(job.serverId);
      if (!client) continue;
      starting.add(job.id);
      void startJob(client, job)
        .then(() => removeJob(job.id))
        .catch((error) => console.warn("[Board] A waiting job did not start", error))
        .finally(() => starting.delete(job.id));
    }
  }, [agents, jobs, policy, removeJob]);
}

/** The Plan limits popover's line on what happens to new jobs as a plan fills up. */
export function describePausePolicy(
  policy: Pick<JobDefaultsSettings, "pausePlanAtPercent" | "fallbackProvider">,
  t: TFunction,
  formatPercent: (percent: number) => string,
): string {
  if (policy.pausePlanAtPercent >= 100) return t("job.limits.neverPause");
  const percent = formatPercent(policy.pausePlanAtPercent);
  return t(policy.fallbackProvider ? "job.limits.pauseThenFallback" : "job.limits.pauseThenWait", {
    percent,
  });
}
