import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MOVED_TO_LABEL, OTHER_VERSION_LABEL } from "@ganger/protocol/agent-labels";
import { claudeProjectDir } from "../agent/providers/claude/project-dir.js";
import { FakeLink } from "../linked-devices/fake-link.js";
import { FakePhone } from "../phone/fake-phone.js";
import { DaemonClient } from "../test-utils/daemon-client.js";
import { createTestGangerDaemon, type TestGangerDaemon } from "../test-utils/ganger-daemon.js";

interface Pc {
  daemon: TestGangerDaemon;
  client: DaemonClient;
  id: string;
  repo: string;
}

let dir: string;
let link: FakeLink;
let desk: Pc;
let lap: Pc;
const claudeBefore = process.env.CLAUDE_CONFIG_DIR;

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

async function startPc(repo: string): Promise<Pc> {
  const daemon = await createTestGangerDaemon({ listen: "0.0.0.0" });
  const client = new DaemonClient({
    url: `ws://127.0.0.1:${daemon.port}/ws`,
    appVersion: "999.0.0",
    clientId: crypto.randomUUID(),
  });
  await client.connect();
  return { daemon, client, id: daemon.daemon.getServerId(), repo };
}

beforeEach(async () => {
  dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ganger-two-pcs-")));
  process.env.CLAUDE_CONFIG_DIR = path.join(dir, "claude");
  mkdirSync(process.env.CLAUDE_CONFIG_DIR);
  writeFileSync(
    path.join(process.env.CLAUDE_CONFIG_DIR, ".credentials.json"),
    JSON.stringify({ claudeAiOauth: { refreshToken: "this PC's own" } }),
  );
  const deskRepo = path.join(dir, "desk", "shop");
  mkdirSync(deskRepo, { recursive: true });
  git(deskRepo, "init", "-q", "-b", "main");
  git(deskRepo, "config", "user.email", "test@example.com");
  git(deskRepo, "config", "user.name", "Test");
  writeFileSync(path.join(deskRepo, "cart.js"), "one\n");
  writeFileSync(path.join(deskRepo, ".gitignore"), ".env\n");
  git(deskRepo, "add", ".");
  git(deskRepo, "commit", "-qm", "First");
  const lapRepo = path.join(dir, "lap", "code", "my-shop");
  mkdirSync(path.dirname(lapRepo), { recursive: true });
  git(dir, "clone", "-q", deskRepo, lapRepo);
  git(lapRepo, "remote", "remove", "origin");

  [desk, lap] = await Promise.all([startPc(deskRepo), startPc(lapRepo)]);
  await Promise.all(
    [desk, lap].map((pc) =>
      pc.client.createWorkspace({ source: { kind: "directory", path: pc.repo } }),
    ),
  );
  link = new FakeLink([
    { id: "desk", name: "studio-pc", type: "desktop", gangerHome: desk.daemon.gangerHome },
    { id: "lap", name: "laptop", type: "laptop", gangerHome: lap.daemon.gangerHome },
    { id: "phone", name: "Pixel", type: "phone" },
  ]);
  await link.start();
  for (const pc of [desk, lap]) {
    await vi.waitFor(
      async () => expect((await pc.client.getSharing()).peers[0]?.serverId).toBeTruthy(),
      { timeout: 15_000 },
    );
  }
}, 60_000);

afterEach(async () => {
  link.stop();
  await Promise.all([desk, lap].map((pc) => pc.client.close()));
  await Promise.all([desk, lap].map((pc) => pc.daemon.close()));
  if (claudeBefore === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = claudeBefore;
  rmSync(dir, { recursive: true, force: true });
}, 30_000);

/** A job on the desk with saved, unsaved and new files, and a chat that names its folder. */
async function startJob() {
  const made = await desk.client.createWorkspace({
    source: { kind: "worktree", cwd: desk.repo, worktreeSlug: "checkout", baseBranch: "main" },
  });
  const { id: workspaceId, workspaceDirectory: cwd } = made.workspace!;
  writeFileSync(path.join(cwd, "cart.js"), "two, not saved\n");
  writeFileSync(path.join(cwd, "new.js"), "new\n");
  writeFileSync(path.join(cwd, ".env"), "KEY=secret\n");
  const agent = await desk.client.createAgent({
    provider: "claude",
    cwd,
    workspaceId,
    title: "Fix the checkout",
    modeId: "bypassPermissions",
  });
  const sessionId = agent.persistence!.sessionId;
  const chat = path.join(await claudeProjectDir(cwd), `${sessionId}.jsonl`);
  mkdirSync(path.dirname(chat), { recursive: true });
  writeFileSync(chat, `${JSON.stringify({ type: "user", cwd, sessionId, message: "Go" })}\n`);
  await say(desk, agent.id, "Say hello");
  return { agentId: agent.id, cwd, sessionId };
}

async function say(pc: Pc, agentId: string, text: string) {
  await pc.client.sendMessage(agentId, text);
  await pc.client.waitForFinish(agentId, 20_000);
}

async function cwdOf(pc: Pc, agentId: string): Promise<string> {
  return (await pc.client.fetchAgent({ agentId }))!.agent.cwd;
}

const stateOn = async (pc: Pc, agentId: string) =>
  (await pc.client.getSharing()).jobs.find((job) => job.agentId === agentId)?.state;

async function copyReaches(pc: Pc, agentId: string) {
  await vi.waitFor(
    async () =>
      expect((await pc.client.getSharing()).copies.map((copy) => copy.agentId)).toContain(agentId),
    { timeout: 15_000 },
  );
}

test("a job moves to the other PC with everything it had, and comes home again", async () => {
  const { agentId, cwd, sessionId } = await startJob();
  expect(await desk.client.checkJobMove(agentId, lap.id)).toMatchObject({
    changedFiles: 2,
    settingsFiles: [".env"],
    refusal: null,
  });

  await desk.client.moveJob(agentId, lap.id);

  const there = await cwdOf(lap, agentId);
  expect(there).not.toBe(cwd);
  expect(readFileSync(path.join(there, "cart.js"), "utf8")).toBe("two, not saved\n");
  expect(readFileSync(path.join(there, "new.js"), "utf8")).toBe("new\n");
  expect(readFileSync(path.join(there, ".env"), "utf8")).toBe("KEY=secret\n");
  expect(git(there, "branch", "--show-current")).toBe(git(cwd, "branch", "--show-current"));
  const chat = path.join(await claudeProjectDir(there), `${sessionId}.jsonl`);
  expect(JSON.parse(readFileSync(chat, "utf8").split("\n")[0]!).cwd).toBe(there);
  expect((await lap.client.getJobState(agentId)).checkpoints.length).toBeGreaterThan(0);

  // Only the PC that has the job may write to its chat.
  expect(await stateOn(desk, agentId)).toBe("away");
  await expect(desk.client.sendMessage(agentId, "Say hello")).rejects.toThrow("laptop");
  const left = (await desk.client.fetchAgent({ agentId }))!.agent;
  expect(left.archivedAt).toBeTruthy();
  expect(left.labels[MOVED_TO_LABEL]).toBe("laptop");
  expect(existsSync(path.join(cwd, "new.js"))).toBe(true);

  // The PC it left has a copy again straight away, not only once the next turn ends.
  await expect
    .poll(
      async () =>
        (await desk.client.getSharing()).copies.map((copy) => [copy.agentId, copy.fromName]),
      {
        timeout: 10_000,
      },
    )
    .toContainEqual([agentId, "laptop"]);

  await say(lap, agentId, "Say hello");
  writeFileSync(path.join(there, "cart.js"), "three\n");
  await lap.client.moveJob(agentId, desk.id);
  expect(await cwdOf(desk, agentId)).toBe(cwd);
  expect(readFileSync(path.join(cwd, "cart.js"), "utf8")).toBe("three\n");
  expect((await desk.client.fetchAgent({ agentId }))!.agent.archivedAt ?? null).toBeNull();
  await say(desk, agentId, "Say hello");
}, 90_000);

test("a phone sees a job only on the PC that has it, and can't write to one that is held", async () => {
  const { agentId, cwd } = await startJob();
  const [onDesk, onLap] = [await FakePhone.open(link), await FakePhone.open(link, "phone", "lap")];
  const wait = { timeout: 20_000 };
  await vi.waitFor(() => expect(onDesk.job(agentId)?.state).toBe("review"), wait);
  expect(onLap.job(agentId)).toBeUndefined();
  await copyReaches(lap, agentId);

  link.setConnected(false);
  await vi.waitFor(
    async () => expect((await lap.client.getSharing()).peers[0]!.online).toBe(false),
    wait,
  );
  await lap.client.carryOnJob(agentId);
  // Both worked on, so neither copy can go without the user's word.
  writeFileSync(path.join(await cwdOf(lap, agentId), "lap.js"), "from the laptop\n");
  await say(lap, agentId, "Say hello");
  writeFileSync(path.join(cwd, "desk.js"), "from the desk\n");
  await say(desk, agentId, "Say hello");
  link.setConnected(true);
  await vi.waitFor(async () => expect(await stateOn(desk, agentId)).toBe("held"), wait);
  const held = await FakePhone.open(link);
  const message = { id: agentId, text: "Say hello" };
  expect(await held.codeOf("job.message", message)).toBe("conflict");
  expect(await held.codeOf("job.merge", { id: agentId })).toBe("conflict");

  await lap.client.chooseJobVersion(agentId, "here");
  await vi.waitFor(async () => expect(await stateOn(desk, agentId)).toBe("away"), wait);
  await vi.waitFor(() => expect(held.snapshot).toBeDefined(), wait);
  await vi.waitFor(() => expect(held.job(agentId)).toBeUndefined(), wait);
  expect(["conflict", "not_found"]).toContain(await held.codeOf("job.message", message));
  const there = await FakePhone.open(link, "phone", "lap");
  await vi.waitFor(() => expect(there.job(agentId)?.state).toBe("review"), wait);
  for (const phone of [onDesk, onLap, held, there]) phone.close();
}, 120_000);

test("a link that drops halfway leaves the job where it was, and a second try works", async () => {
  await desk.client.setSharingSettings({ keepCopies: false });
  const { agentId, cwd } = await startJob();
  // Larger than what is let through, and nothing that packs well.
  writeFileSync(path.join(cwd, "photo.bin"), randomBytes(65_536));
  for (let n = 0; n < 6; n += 1) {
    writeFileSync(path.join(cwd, `photo-${n}.bin`), randomBytes(1_000_000));
  }
  link.dropAfterBytes = 2_500_000;
  await expect(desk.client.moveJob(agentId, lap.id)).rejects.toThrow();

  expect(await stateOn(desk, agentId)).not.toBe("away");
  expect(await lap.client.fetchAgent({ agentId }).catch(() => null)).toBeNull();
  await say(desk, agentId, "Say hello");

  link.setConnected(true);
  await vi.waitFor(async () =>
    expect((await desk.client.getSharing()).peers[0]!.online).toBe(true),
  );
  await desk.client.moveJob(agentId, lap.id);
  expect(existsSync(path.join(await cwdOf(lap, agentId), "photo-5.bin"))).toBe(true);
}, 90_000);

test("with one PC gone the other carries on from the copy, and the user picks when it is back", async () => {
  const { agentId, cwd } = await startJob();
  await copyReaches(lap, agentId);

  link.setConnected(false);
  await vi.waitFor(async () =>
    expect((await lap.client.getSharing()).peers[0]!.online).toBe(false),
  );
  await lap.client.carryOnJob(agentId);
  const there = await cwdOf(lap, agentId);
  expect(readFileSync(path.join(there, "cart.js"), "utf8")).toBe("two, not saved\n");
  writeFileSync(path.join(there, "lap.js"), "from the laptop\n");
  await say(lap, agentId, "Say hello");
  // The first PC never knew, and worked on too.
  writeFileSync(path.join(cwd, "desk.js"), "from the desk\n");
  await say(desk, agentId, "Say hello");

  link.setConnected(true);
  await vi.waitFor(async () => expect(await stateOn(desk, agentId)).toBe("held"), {
    timeout: 15_000,
  });
  const versions = await lap.client.getJobVersions(agentId);
  expect(versions).toMatchObject({
    peerName: "studio-pc",
    here: { files: 1, added: 1 },
    there: { files: 1, added: 1 },
  });
  await expect(desk.client.sendMessage(agentId, "Say hello")).rejects.toThrow();

  await lap.client.chooseJobVersion(agentId, "here");
  await vi.waitFor(async () => expect(await stateOn(desk, agentId)).toBe("away"));
  const other = (await desk.client.fetchAgent({ agentId }))!.agent;
  expect(other.labels[OTHER_VERSION_LABEL]).toBe("laptop");
  expect(existsSync(path.join(cwd, "desk.js"))).toBe(true);
  await say(lap, agentId, "Say hello");
}, 90_000);

test("templates, addresses and schedules are on both PCs, and a schedule belongs to one", async () => {
  await desk.client.saveTemplate({
    name: "Update packages",
    description: "",
    prompt: "Update the packages",
    provider: "claude",
    model: null,
    projectRoot: desk.repo,
    schedule: { days: [1], time: "09:00" },
  } as never);
  await desk.client.setEgressHost("api.example.com", true).catch(() => undefined);

  await vi.waitFor(
    async () =>
      expect((await lap.client.listTemplates()).map((t) => t.name)).toEqual(["Update packages"]),
    { timeout: 40_000, interval: 500 },
  );
  const [template] = await lap.client.listTemplates();
  expect(template!.projectRoot).toBe(lap.repo);
  const { schedules } = await lap.client.scheduleList();
  expect(schedules).toHaveLength(1);
  expect(schedules[0]).toMatchObject({ runsOn: { serverId: desk.id, name: "studio-pc" } });
  const run = await lap.client.scheduleRunOnce({ id: schedules[0]!.id }).catch((e: Error) => e);
  expect(JSON.stringify(run) + String(run)).toContain("studio-pc");

  await lap.client.deleteTemplate(template!.id);
  await vi.waitFor(async () => expect(await desk.client.listTemplates()).toEqual([]), {
    timeout: 40_000,
    interval: 500,
  });
}, 100_000);
