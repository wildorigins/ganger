import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WaitingJob } from "@ganger/protocol/planned-jobs";
import { handOverJobs, mergeWaitingJobs, useJobQueuesStore } from "@/board/job-queue";
import { usePlannedJobsStore } from "@/board/planned-jobs-store";

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: async () => null,
    setItem: async () => undefined,
    removeItem: async () => {},
  },
}));

function job(id: string, serverId = "s1"): WaitingJob {
  return {
    id,
    planId: "p1",
    planTitle: "Reminders",
    serverId,
    projectKey: "booking",
    projectName: "booking",
    title: id,
    part: 1,
    parts: 1,
    after: [],
    createdAt: "2026-12-31T10:00:00Z",
    projectId: "proj",
    repoRoot: "/booking",
    provider: "claude",
    prompt: "Do it",
    ownWorkspace: true,
    ignoreSlots: false,
  };
}

const queued = (entry: WaitingJob) => ({ ...entry, agentId: `agent-${entry.id}`, error: null });
const localIds = () => usePlannedJobsStore.getState().jobs.map((entry) => entry.id);

describe("handing this device's waiting jobs to their host", () => {
  beforeEach(() => {
    usePlannedJobsStore.setState({ jobs: [job("a"), job("b"), job("c", "s2")] });
    useJobQueuesStore.setState({ queues: {} });
  });

  it("gives each host its own jobs and forgets them here", async () => {
    const queueJobs = vi.fn(async (jobs: WaitingJob[]) => ({
      paused: false,
      jobs: jobs.map(queued),
    }));
    await handOverJobs({ queueJobs }, "s1");
    await handOverJobs({ queueJobs }, "s1");
    expect(queueJobs).toHaveBeenCalledTimes(1);
    expect(localIds()).toEqual(["c"]);
    const { queues } = useJobQueuesStore.getState();
    expect(mergeWaitingJobs(queues, usePlannedJobsStore.getState().jobs)).toHaveLength(3);
  });

  it("keeps them when the host did not answer, to send the same ones again", async () => {
    const lost = { queueJobs: () => Promise.reject(new Error("lost")) };
    await expect(handOverJobs(lost, "s1")).rejects.toThrow("lost");
    expect(localIds()).toEqual(["a", "b", "c"]);
  });

  it("shows a job once while it is both here and on the host", () => {
    const queues = { s1: { paused: false, jobs: [queued(job("a"))] } };
    expect(mergeWaitingJobs(queues, [job("a")])).toEqual([queued(job("a"))]);
  });
});
