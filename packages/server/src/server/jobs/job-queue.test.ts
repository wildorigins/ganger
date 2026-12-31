import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PLAN_LABELS, type BoardAgent } from "@ganger/protocol/board";
import {
  DEFAULT_RUNNER_POLICY,
  type RunnerPolicy,
  type WaitingJob,
} from "@ganger/protocol/planned-jobs";
import { JobQueue, StartCutOffError, type KeptJob } from "./job-queue.js";

function waiting(id: string, part = 1, after: number[] = []): WaitingJob {
  return {
    id,
    planId: "plan",
    planTitle: "A plan",
    serverId: "another-name-for-this-pc",
    projectKey: "p",
    projectName: "p",
    title: id,
    part,
    parts: 3,
    after,
    createdAt: "2026-12-31T20:00:00Z",
    projectId: "proj",
    repoRoot: "/repo",
    provider: "claude",
    prompt: "Do it",
    ownWorkspace: true,
    ignoreSlots: false,
  };
}

async function setup(home?: string) {
  const gangerHome = home ?? (await mkdtemp(path.join(os.tmpdir(), "job-queue-")));
  const agents: BoardAgent[] = [];
  const started: KeptJob[] = [];
  const listeners = new Set<() => void>();
  const board = {
    ready: true,
    watch(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const world = {
    policy: { ...DEFAULT_RUNNER_POLICY } as RunnerPolicy,
    fail: null as Error | null,
    now: Date.parse("2026-12-31T20:00:00Z"),
  };
  const queue = new JobQueue({
    gangerHome,
    serverId: "here",
    logger: { warn: () => undefined },
    board,
    agents: async () => agents,
    policy: async () => world.policy,
    startJob: async (job) => {
      if (world.fail) throw world.fail;
      started.push(job);
      agents.push(agentFor(job, "running"));
    },
    now: () => world.now,
  });
  await queue.load();
  const changed = async () => {
    for (const listener of listeners) listener();
    await queue.settled();
  };
  const finish = async (id: string, patch: Partial<BoardAgent> = {}) => {
    const job = started.find((entry) => entry.id === id)!;
    const index = agents.findIndex((agent) => agent.id === job.agentId);
    agents[index] = { ...agentFor(job, "idle"), ...patch };
    await changed();
  };
  return { gangerHome, queue, started, agents, world, changed, finish };
}

function agentFor(job: KeptJob, status: string): BoardAgent {
  return {
    id: job.agentId,
    status,
    turn: { phase: "idle" },
    createdAt: new Date(0),
    lastActivityAt: new Date(0),
    labels: { [PLAN_LABELS.plan]: job.planId, [PLAN_LABELS.part]: String(job.part) },
  };
}

const ids = (jobs: readonly { id: string }[]) => jobs.map((job) => job.id);

describe("the job queue", () => {
  it("starts a job once the parts it waits for are done, not when one was stopped", async () => {
    const { queue, started, finish } = await setup();
    queue.start();
    await queue.add([waiting("a"), waiting("b", 2, [1])]);
    await queue.settled();
    expect(ids(started)).toEqual(["a"]);
    expect(ids(queue.view().jobs)).toEqual(["b"]);

    await finish("a", { unfinished: true });
    expect(ids(started)).toEqual(["a"]);
    await finish("a");
    expect(ids(started)).toEqual(["a", "b"]);
    expect(queue.view().jobs).toEqual([]);
  });

  it("keeps to the slots, and to one start for a job that is sent again", async () => {
    const { queue, started, world, finish } = await setup();
    world.policy = { ...DEFAULT_RUNNER_POLICY, maxRunning: 1 };
    queue.start();
    await Promise.all([queue.add([waiting("a"), waiting("b", 2)]), queue.add([waiting("a")])]);
    await queue.settled();
    expect(ids(started)).toEqual(["a"]);
    await queue.add([waiting("a")]);
    await finish("a");
    expect(ids(started)).toEqual(["a", "b"]);
  });

  it("holds new jobs while paused, also after a restart, and goes on when it is lifted", async () => {
    const first = await setup();
    await first.queue.setPaused(true);
    first.queue.start();
    await first.queue.add([waiting("a")]);
    await first.queue.settled();
    expect(first.started).toEqual([]);
    await first.queue.stop();

    const second = await setup(first.gangerHome);
    second.queue.start();
    await second.changed();
    expect(second.queue.paused).toBe(true);
    expect(ids(second.queue.view().jobs)).toEqual(["a"]);
    expect(second.started).toEqual([]);
    await second.queue.setPaused(false);
    await second.queue.settled();
    expect(ids(second.started)).toEqual(["a"]);
    expect(second.started[0]?.agentId).toBe(first.queue.view().jobs[0]?.agentId);
  });

  it("tries again later after a failure, and as a new agent only when the start was cut off", async () => {
    const { queue, started, world, changed } = await setup();
    queue.start();
    world.fail = new Error("No such folder");
    const [job] = await queue.add([waiting("a")]);
    await queue.settled();
    expect(queue.view().jobs[0]).toMatchObject({ error: "No such folder", agentId: job!.agentId });
    world.fail = null;
    await changed();
    expect(started).toEqual([]);

    world.now += 60_000;
    world.fail = new StartCutOffError("unknown");
    await changed();
    expect(queue.view().jobs[0]).toMatchObject({ attempt: 1 });
    expect(queue.view().jobs[0]?.agentId).not.toBe(job!.agentId);
    world.fail = null;
    world.now += 120_000;
    await changed();
    expect(ids(started)).toEqual(["a"]);
  });

  it("lets go of what waited for a job the user took out", async () => {
    const { queue } = await setup();
    await queue.setPaused(true);
    await queue.add([waiting("a"), waiting("b", 2, [1])]);
    expect(await queue.remove("a")).toBe(true);
    expect(await queue.remove("a")).toBe(false);
    expect(queue.view().jobs.map((job) => job.after)).toEqual([[]]);
    await queue.add([waiting("a")]);
    expect(ids(queue.view().jobs)).toEqual(["b"]);
  });

  it("pauses and keeps the text when its file can't be read", async () => {
    const { gangerHome } = await setup();
    await writeFile(path.join(gangerHome, "job-queue.json"), "{ half");
    const { queue } = await setup(gangerHome);
    expect(queue.paused).toBe(true);
    expect(await readFile(path.join(gangerHome, "job-queue.json.unreadable"), "utf8")).toBe(
      "{ half",
    );
  });
});
