import { useEffect, useMemo } from "react";
import type { TFunction } from "i18next";
import type { JobDefaultsSettings } from "@ganger/protocol/settings-pages";
import type { DaemonClient } from "@ganger/client/internal/daemon-client";
import type { AggregatedAgent } from "@/hooks/use-aggregated-agents";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { useSettingsPages } from "@/settings-pages/use-settings-pages";
import { useUsageHostReports } from "@/usage/queries";
import {
  buildJobLabels,
  DEFAULT_RUNNER_POLICY,
  type JobStartRequest,
  jobWorktreeSlug,
  planPercentFrom,
  readyWaitingJobs,
  type RunnerPolicy,
} from "@ganger/protocol/planned-jobs";
import { usePlannedJobsStore } from "@/board/planned-jobs-store";

export async function startJob(client: DaemonClient, job: JobStartRequest) {
  const payload = await client.createWorkspace({
    idempotencyKey: job.id,
    title: job.title,
    source: job.ownWorkspace
      ? {
          kind: "worktree",
          cwd: job.repoRoot,
          projectId: job.projectId,
          worktreeSlug: jobWorktreeSlug(job),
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

const starting = new Set<string>();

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
