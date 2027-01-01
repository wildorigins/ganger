import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { WaitingJob } from "@ganger/protocol/planned-jobs";
import { isUserOnlyOperation } from "../authorization/index.js";
import { DaemonClient } from "../test-utils/daemon-client.js";
import { createTestAgentClients } from "../test-utils/fake-agent-client.js";
import { createTestGangerDaemon, type TestGangerDaemon } from "../test-utils/ganger-daemon.js";
import { createScriptedAgentClient } from "../test-utils/scripted-agent-client.js";

let dir: string;
let repo: string;
let daemon: TestGangerDaemon;
let client: DaemonClient;
let release: Map<string, () => void>;

async function start(cleanup = true): Promise<void> {
  daemon = await createTestGangerDaemon({
    gangerHomeRoot: path.join(dir, "home"),
    cleanup,
    agentClients: {
      ...createTestAgentClients(),
      claude: createScriptedAgentClient("claude", async (turn) => {
        const title = turn.prompt.split("\n")[0]!;
        await new Promise<void>((resolve) => release.set(title, resolve));
        turn.say(`Did ${title}`);
      }),
    },
  });
  client = new DaemonClient({
    url: `ws://127.0.0.1:${daemon.port}/ws`,
    appVersion: "999.0.0",
    clientId: crypto.randomUUID(),
  });
  await client.connect();
}

beforeEach(async () => {
  release = new Map();
  dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ganger-queue-")));
  repo = path.join(dir, "shop");
  mkdirSync(repo);
  mkdirSync(path.join(dir, "home"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  writeFileSync(path.join(repo, "cart.js"), "one\n");
  git("add", ".");
  git("commit", "-qm", "First");
  await start(false);
}, 60_000);

afterEach(async () => {
  await client.close();
  await daemon.close();
  rmSync(dir, { recursive: true, force: true });
}, 30_000);

async function plan(titles: string[], after: number[][]): Promise<WaitingJob[]> {
  const { projects } = await client.listProjects();
  let project = projects[0];
  if (!project) {
    await client.createWorkspace({ source: { kind: "directory", path: repo } });
    project = (await client.listProjects()).projects[0];
  }
  return titles.map((title, index) => ({
    id: `plan-${title}`,
    planId: "plan",
    planTitle: "Shop",
    serverId: daemon.daemon.getServerId(),
    projectKey: "shop",
    projectName: "shop",
    title,
    part: index + 1,
    parts: titles.length,
    after: after[index] ?? [],
    createdAt: new Date().toISOString(),
    projectId: project!.projectId,
    repoRoot: repo,
    provider: "claude",
    prompt: title,
    ownWorkspace: true,
    ignoreSlots: false,
  }));
}

const titles = async () =>
  (await client.fetchAgents()).entries.map((entry) => entry.agent.title).sort();

async function begun(title: string) {
  await vi.waitFor(() => expect([...release.keys()]).toContain(title), { timeout: 15_000 });
}

test("a plan runs on the daemon, part after part, and each part once", async () => {
  const jobs = await plan(["Schema", "Api"], [[], [1]]);
  const seen: number[] = [];
  const subscription = client.observeJobQueue();
  subscription.subscribe({
    snapshot: ({ queue }) => seen.push(queue.jobs.length),
    update: (message) => {
      if (message.type === "jobs.queue.changed") seen.push(message.payload.queue.jobs.length);
    },
  });
  await subscription.ready;
  await Promise.all([client.queueJobs(jobs), client.queueJobs(jobs)]);
  await begun("Schema");
  await client.queueJobs(jobs);
  expect(await titles()).toEqual(["Schema"]);
  release.get("Schema")!();
  await begun("Api");
  expect(await titles()).toEqual(["Api", "Schema"]);
  await vi.waitFor(() => expect(seen.at(-1)).toBe(0));
  expect(seen[0]).toBe(0);
  expect(Math.max(...seen)).toBe(2);
}, 60_000);

test("the pause holds the queue and the schedules, and outlives a restart", async () => {
  const jobs = await plan(["Schema"], [[]]);
  await client.setNewJobsPaused(true);
  await client.queueJobs(jobs);
  const made = await client.scheduleCreate({
    prompt: "Nightly",
    // Older apps still make these, and it is the only kind that comes round within a test.
    cadence: { type: "every", everyMs: 1000 } as never,
    target: { type: "new-agent", config: { provider: "claude", cwd: repo } },
    runOnCreate: false,
  });
  expect(made.error).toBeNull();
  await new Promise((resolve) => setTimeout(resolve, 2500));
  expect(release.size).toBe(0);

  await client.close();
  await daemon.close();
  await start(false);
  const { queue } = await client.observeJobQueue().ready;
  expect(queue).toMatchObject({ paused: true, jobs: [{ title: "Schema", error: null }] });
  await new Promise((resolve) => setTimeout(resolve, 1500));
  expect(release.size).toBe(0);

  await client.setNewJobsPaused(false);
  await begun("Schema");
  await begun("Nightly");
}, 60_000);

test("stop all ends every agent, and nothing takes its place", async () => {
  const jobs = await plan(["Schema", "Api"], [[], [1]]);
  await client.queueJobs(jobs);
  await begun("Schema");
  expect(await client.stopAllJobs()).toBe(1);
  const { entries } = await client.fetchAgents();
  expect(entries.map((entry) => entry.agent.status)).toEqual(["idle"]);
  const { queue } = await client.observeJobQueue().ready;
  expect(queue).toMatchObject({ paused: true, jobs: [{ title: "Api" }] });

  // Lifting the pause does not take the stopped part for a finished one.
  await client.setNewJobsPaused(false);
  await new Promise((resolve) => setTimeout(resolve, 1000));
  expect([...release.keys()]).not.toContain("Api");
}, 60_000);

test("an agent can look at the queue but not change it", () => {
  for (const type of [
    "jobs.queue.add.request",
    "jobs.queue.remove.request",
    "jobs.queue.set_paused.request",
    "jobs.stop_all.request",
  ] as const) {
    expect(isUserOnlyOperation(type)).toBe(true);
  }
  expect(isUserOnlyOperation("jobs.queue.get.request")).toBe(false);
});
