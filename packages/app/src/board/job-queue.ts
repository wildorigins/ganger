import { useCallback, useEffect, useMemo } from "react";
import { create } from "zustand";
import type { DaemonClient } from "@ganger/client/internal/daemon-client";
import type { JobQueueState } from "@ganger/protocol/job-queue";
import type { WaitingJob } from "@ganger/protocol/planned-jobs";
import { usePlannedJobsStore } from "@/board/planned-jobs-store";
import { useHostFeature } from "@/runtime/host-features";
import {
  getHostRuntimeStore,
  useHostRuntimeClient,
  useHostRuntimeIsConnected,
} from "@/runtime/host-runtime";

interface JobQueuesState {
  /** Each host's waiting jobs, as it last said. */
  queues: Record<string, JobQueueState>;
  setQueue: (serverId: string, queue: JobQueueState | null) => void;
}

export const useJobQueuesStore = create<JobQueuesState>()((set) => ({
  queues: {},
  setQueue: (serverId, queue) =>
    set((state) => {
      const queues = { ...state.queues };
      if (queue) queues[serverId] = queue;
      else delete queues[serverId];
      return { queues };
    }),
}));

/** What the board shows in Up next: the hosts' own queues, and jobs still on their way to one. */
export function mergeWaitingJobs(
  queues: Record<string, JobQueueState>,
  local: readonly WaitingJob[],
): WaitingJob[] {
  const jobs = new Map<string, WaitingJob>();
  for (const job of local) jobs.set(job.id, job);
  for (const queue of Object.values(queues)) {
    for (const job of queue.jobs) jobs.set(job.id, job);
  }
  return [...jobs.values()];
}

export function useWaitingJobs(): WaitingJob[] {
  const queues = useJobQueuesStore((state) => state.queues);
  const local = usePlannedJobsStore((state) => state.jobs);
  return useMemo(() => mergeWaitingJobs(queues, local), [queues, local]);
}

/**
 * Hands a host the jobs this device keeps for it. The host knows a job it already has, so sending
 * one again after a lost answer is safe, and a job leaves this device only once the host has it.
 */
export async function handOverJobs(
  client: Pick<DaemonClient, "queueJobs">,
  serverId: string,
): Promise<void> {
  const jobs = usePlannedJobsStore.getState().jobs.filter((job) => job.serverId === serverId);
  if (jobs.length === 0) return;
  const queue = await client.queueJobs(jobs);
  useJobQueuesStore.getState().setQueue(serverId, queue);
  for (const job of jobs) usePlannedJobsStore.getState().removeJob(job.id);
}

/** Keeps a host's queue on the board, and gives the host the jobs this device held for it. */
export function useHostJobQueue(serverId: string): void {
  const client = useHostRuntimeClient(serverId);
  const connected = useHostRuntimeIsConnected(serverId);
  const supported = useHostFeature(serverId, "jobQueue");
  const waiting = usePlannedJobsStore(
    (state) => state.jobs.filter((job) => job.serverId === serverId).length,
  );
  const active = connected && supported ? client : null;

  useEffect(() => {
    if (!active) return undefined;
    const { setQueue } = useJobQueuesStore.getState();
    const subscription = active.observeJobQueue();
    const unsubscribe = subscription.subscribe({
      snapshot: ({ queue }) => setQueue(serverId, queue),
      update: (message) => {
        if (message.type === "jobs.queue.changed") setQueue(serverId, message.payload.queue);
      },
    });
    void subscription.ready.catch((error: unknown) =>
      console.warn("[Board] The host's waiting jobs could not be read", error),
    );
    return () => {
      unsubscribe();
      void subscription.release().catch(() => undefined);
      setQueue(serverId, null);
    };
  }, [active, serverId]);

  useEffect(() => {
    if (!active || waiting === 0) return;
    void handOverJobs(active, serverId).catch((error: unknown) =>
      console.warn("[Board] The host did not take the waiting jobs", error),
    );
  }, [active, serverId, waiting]);
}

/** Whether any host holds its new jobs, and a way to let them go on. */
export function useNewJobsPause(): { paused: boolean; resume: () => void } {
  const queues = useJobQueuesStore((state) => state.queues);
  const pausedOn = useMemo(
    () => Object.keys(queues).filter((serverId) => queues[serverId]?.paused),
    [queues],
  );
  const resume = useCallback(() => {
    for (const serverId of pausedOn) {
      void getHostRuntimeStore()
        .getClient(serverId)
        ?.setNewJobsPaused(false)
        .catch((error: unknown) => console.warn("[Board] New jobs are still paused", error));
    }
  }, [pausedOn]);
  return { paused: pausedOn.length > 0, resume };
}
