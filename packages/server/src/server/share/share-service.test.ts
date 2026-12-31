import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import pino from "pino";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { claudeProjectFolder } from "../agent/providers/claude/project-dir.js";
import { FakeLink } from "../linked-devices/fake-link.js";
import { LinkSocket } from "../linked-devices/link-socket.js";
import { setSecretStore } from "../secret-store.js";
import { PeerChannel } from "./peer-channel.js";
import { ShareService, type JobHost, type JobOnThisPc } from "./share-service.js";
import type { JobManifest, JobSecrets, Staged } from "./shared-job-store.js";

const AGENT = "job-1";
const SESSION = "0d9c1f7e-1111-4222-8333-444455556666";
const logger = pino({ level: "silent" });
let dir = "";
let link: FakeLink;
let desk: Pc;
let lap: Pc;

function git(cwd: string, ...args: string[]): string {
  const identity = ["-c", "user.name=Test", "-c", "user.email=test@example.com"];
  return execFileSync("git", [...identity, ...args], { cwd, encoding: "utf8" }).trim();
}

/** One PC: real folders and git, and a stand-in for the agent that notes who may write. */
class Pc implements JobHost {
  readonly home: string;
  readonly gangerHome: string;
  readonly project: string;
  readonly socket: LinkSocket;
  readonly channel: PeerChannel;
  share: ShareService;
  job: JobOnThisPc | null = null;
  running = false;
  refuses: string | null = null;
  adopted: JobSecrets | null = null;

  constructor(readonly id: string) {
    this.home = path.join(dir, id);
    this.gangerHome = path.join(this.home, ".ganger");
    this.project = path.join(this.home, id === "lap" ? "code/shop" : "shop");
    mkdirSync(this.gangerHome, { recursive: true });
    this.socket = new LinkSocket(this.gangerHome, logger);
    this.channel = new PeerChannel((device) => this.socket.open(device, { kind: "share" }), logger);
    this.socket.handle("share", ({ deviceId, socket }) => this.channel.accept(deviceId, socket));
    this.share = this.open();
  }

  open(): ShareService {
    return new ShareService({
      gangerHome: this.gangerHome,
      host: this,
      channel: this.channel,
      self: () => ({ deviceId: this.id, name: this.id }),
      reachable: () =>
        this.socket
          .list()
          .filter((device) => device.usable)
          .map((device) => ({ deviceId: device.id, name: device.name })),
      logger,
    });
  }

  get peer() {
    return { deviceId: this.id, name: this.id };
  }
  get transcript() {
    const folder = claudeProjectFolder(this.job!.cwd);
    return path.join(this.home, ".claude/projects", folder, `${SESSION}.jsonl`);
  }
  /** What an agent's turn does: it writes to the folder and to the chat, if it may. */
  turn(text: string): void {
    const refusal = this.share.writeRefusal(AGENT);
    if (refusal) throw new Error(refusal);
    writeFileSync(path.join(this.job!.root, "cart.js"), `${text}\n`);
    mkdirSync(path.dirname(this.transcript), { recursive: true });
    appendFileSync(this.transcript, `${JSON.stringify({ cwd: this.job!.cwd, text })}\n`);
  }

  env() {
    return { HOME: this.home, CLAUDE_CONFIG_DIR: path.join(this.home, ".claude") };
  }
  async find(): Promise<JobOnThisPc> {
    if (!this.job) throw new Error("No such job here.");
    return { ...this.job, working: this.running, env: this.env() };
  }
  async settle() {
    const was = this.running;
    this.running = false;
    return was;
  }
  async resume(agentId: string, working: boolean) {
    const refusal = this.share.writeRefusal(agentId);
    if (refusal) throw new Error(refusal);
    this.running = working;
  }
  async retire() {
    this.running = false;
  }
  async refusal() {
    return this.refuses;
  }
  async findProject() {
    return existsSync(this.project) ? this.project : null;
  }
  async createProject() {
    return this.project;
  }
  async folderFor() {
    let name = "job";
    while (existsSync(path.join(this.home, "worktrees", name))) name += "x";
    return path.join(this.home, "worktrees", name);
  }
  async adopt(input: { manifest: JobManifest; secrets: JobSecrets; staged: Staged }) {
    this.adopted = input.secrets;
    this.job = {
      ...(desk.job ?? lap.job)!,
      root: input.staged.root,
      cwd: input.staged.cwd,
      projectRoot: this.project,
      record: { ...input.manifest.agent, cwd: input.staged.cwd },
    };
  }
}

const read = (file: string) => readFileSync(file, "utf8");

beforeEach(async () => {
  setSecretStore({ kind: "config", get: () => null, set: () => false, delete: () => undefined });
  dir = mkdtempSync(path.join(os.tmpdir(), "ganger-share-service-"));
  desk = new Pc("desk");
  lap = new Pc("lap");
  git(dir, "init", "-q", "-b", "main", desk.project);
  writeFileSync(path.join(desk.project, ".gitignore"), ".env\n");
  writeFileSync(path.join(desk.project, "cart.js"), "start\n");
  git(desk.project, "add", "-A");
  git(desk.project, "commit", "-qm", "Start");
  git(dir, "clone", "-q", desk.project, lap.project);
  const root = path.join(desk.home, "worktrees/cart");
  git(desk.project, "worktree", "add", "-q", "-b", "job/cart", root);
  writeFileSync(path.join(root, ".env"), "KEY=1\n");
  desk.job = {
    agentId: AGENT,
    title: "Fix the cart",
    family: "claude",
    sessionId: SESSION,
    root,
    cwd: root,
    projectRoot: desk.project,
    projectName: "shop",
    projectKey: null,
    baseBranch: "main",
    working: true,
    record: {
      id: AGENT,
      provider: "claude",
      persistence: { provider: "claude", sessionId: SESSION },
      launchEnv: { ANTHROPIC_API_KEY: "sign-in", PORT: "1" },
    },
    records: { run: null, job: null },
  };
  desk.turn("one");
  desk.running = true;
  for (const pc of [desk, lap]) {
    await pc.socket.start();
    await pc.share.start();
  }
  link = new FakeLink([
    { id: "desk", name: "desk", type: "desktop", gangerHome: desk.gangerHome },
    { id: "lap", name: "lap", type: "laptop", gangerHome: lap.gangerHome },
  ]);
  await link.start();
  await vi.waitFor(() => expect(desk.socket.list()).toHaveLength(1));
});

afterEach(async () => {
  link.stop();
  for (const pc of [desk, lap]) {
    pc.channel.close();
    await pc.socket.stop();
  }
  setSecretStore(null);
  rmSync(dir, { recursive: true, force: true });
});

const linkIsUp = (up: boolean) =>
  vi.waitFor(() => {
    for (const pc of [desk, lap]) expect(pc.socket.list().every((d) => d.usable === up)).toBe(true);
  });

function expectOneOwner(owner: Pc, other: Pc) {
  expect(owner.share.writeRefusal(AGENT)).toBeNull();
  expect(() => other.turn("not mine")).toThrow();
}

it("moves a job with its files, settings and chat, and it goes on there", async () => {
  await desk.share.move(AGENT, lap.peer);
  expectOneOwner(lap, desk);
  expect([desk.running, lap.running]).toEqual([false, true]);
  const { root } = lap.job!;
  expect(read(path.join(root, "cart.js"))).toBe("one\n");
  expect(read(path.join(root, ".env"))).toBe("KEY=1\n");
  expect(git(root, "branch", "--show-current")).toBe("job/cart");
  expect(JSON.parse(read(lap.transcript))).toEqual({ cwd: root, text: "one" });
  expect(lap.adopted?.launchEnv).toEqual({ PORT: "1" });

  // And home again, into the folder it left.
  lap.turn("two");
  await lap.share.move(AGENT, desk.peer);
  expectOneOwner(desk, lap);
  expect(read(path.join(desk.job!.root, "cart.js"))).toBe("two\n");
  expect(readdirSync(path.join(desk.home, "worktrees"))).toEqual(["cart"]);
  expect(read(desk.transcript).trim().split("\n")).toHaveLength(2);
});

it("stays where it was when the link drops halfway, and only the rest is sent next time", async () => {
  appendFileSync(
    desk.transcript,
    `${JSON.stringify({ text: randomBytes(3_000_000).toString("hex") })}\n`,
  );
  link.dropAfterBytes = 5_000_000;
  await expect(desk.share.move(AGENT, lap.peer)).rejects.toThrow("link to the other PC dropped");
  expectOneOwner(desk, lap);
  expect(desk.running).toBe(true);
  expect(existsSync(path.join(lap.home, "worktrees"))).toBe(false);
  const kept = readdirSync(path.join(lap.gangerHome, "sharing/chunks", AGENT)).length;
  expect(kept).toBeGreaterThan(0);

  link.setConnected(true);
  await linkIsUp(true);
  await desk.share.move(AGENT, lap.peer);
  expectOneOwner(lap, desk);
  expect(read(lap.transcript).length).toBe(
    read(desk.transcript).replaceAll(desk.job!.root, lap.job!.root).length,
  );
});

it.each(["stage", "start"])(
  "never has two owners when the link drops at the %s step",
  async (step) => {
    const call = desk.channel.call.bind(desk.channel);
    vi.spyOn(desk.channel, "call").mockImplementation(async (device, name, body) => {
      if (name !== step) return call(device, name, body);
      // The other PC did its part, and its answer is what gets lost.
      if (step === "stage") await call(device, name, body);
      link.setConnected(false);
      return call(device, name, body);
    });
    const moving = desk.share.move(AGENT, lap.peer);
    if (step === "stage") {
      await expect(moving).rejects.toThrow();
      expectOneOwner(desk, lap);
      expect(desk.running).toBe(true);
    } else {
      await moving;
      // Given away and not yet started: for now neither PC may write.
      expect(() => desk.turn("x")).toThrow("runs on lap now");
      expect(() => lap.turn("x")).toThrow();
    }
    vi.restoreAllMocks();
    link.setConnected(true);
    await linkIsUp(true);
    await desk.share.meet(lap.peer);
    await lap.share.meet(desk.peer);
    if (step === "stage") {
      expectOneOwner(desk, lap);
      expect(readdirSync(path.join(lap.home, "worktrees"))).toEqual([]);
    } else {
      expectOneOwner(lap, desk);
      expect(lap.running).toBe(true);
    }
  },
);

it("stays where it was when the other PC can't run it, without stopping the agent", async () => {
  lap.refuses = "Claude Code isn't signed in on lap.";
  const settle = vi.spyOn(desk, "settle");
  await expect(desk.share.move(AGENT, lap.peer)).rejects.toThrow("isn't signed in on lap");
  expect(settle).not.toHaveBeenCalled();
  expectOneOwner(desk, lap);
});

it("does not take a job whose files arrived changed", async () => {
  const call = desk.channel.call.bind(desk.channel);
  vi.spyOn(desk.channel, "call").mockImplementation((device, name, body) =>
    call(device, name, name.startsWith("chunk/") ? Buffer.from("wrong") : body),
  );
  await expect(desk.share.move(AGENT, lap.peer)).rejects.toThrow("damaged");
  expectOneOwner(desk, lap);
});

async function carryOnFromCopy() {
  await desk.share.copyTo(AGENT, lap.peer);
  await expect(lap.share.carryOn(AGENT)).rejects.toThrow("desk is on");
  link.setConnected(false);
  await linkIsUp(false);
  expect(lap.share.listCopies()).toMatchObject([{ agentId: AGENT, title: "Fix the cart" }]);
  await lap.share.carryOn(AGENT);
  lap.turn("on the laptop");
}
async function backTogether() {
  link.setConnected(true);
  await linkIsUp(true);
  await desk.share.meet(lap.peer);
  await lap.share.meet(desk.peer);
}

it("carries on from the copy, and the PC that did nothing since gives way", async () => {
  desk.running = false;
  await carryOnFromCopy();
  await backTogether();
  expectOneOwner(lap, desk);
  expect(lap.share.store.get(AGENT)).toMatchObject({ rival: null, carriedOn: null });
});

it.each(["here", "there"] as const)(
  "keeps both versions when both moved on, until the user picks (%s)",
  async (keep) => {
    await carryOnFromCopy();
    expect(lap.running).toBe(true);
    desk.turn("on the desk meanwhile");
    await backTogether();
    expect(desk.share.store.get(AGENT).state.kind).toBe("held");
    expect(lap.share.store.get(AGENT).rival?.deviceId).toBe("desk");
    expect(read(path.join(desk.job!.root, "cart.js"))).toBe("on the desk meanwhile\n");
    expect(read(path.join(lap.job!.root, "cart.js"))).toBe("on the laptop\n");

    await lap.share.choose(AGENT, keep);
    const [winner, loser] = keep === "here" ? [lap, desk] : [desk, lap];
    expectOneOwner(winner, loser);
    expect(winner.share.store.get(AGENT)).toMatchObject({ rival: null, carriedOn: null });
    // The one not kept is still there to look at.
    expect(existsSync(path.join(loser.job!.root, "cart.js"))).toBe(true);
    await desk.share.meet(lap.peer);
    await lap.share.meet(desk.peer);
    expectOneOwner(winner, loser);
  },
);

it("does not lock up when both PCs send each other their copy at once", async () => {
  await desk.share.copyTo(AGENT, lap.peer);
  link.setConnected(false);
  await vi.waitFor(() => expect(lap.socket.list()[0]!.usable).toBe(false));
  await lap.share.carryOn(AGENT);
  link.setConnected(true);
  await vi.waitFor(() => expect(lap.socket.list()[0]!.usable).toBe(true));
  await vi.waitFor(() => expect(desk.socket.list()[0]!.usable).toBe(true));
  await Promise.all([desk.share.copyTo(AGENT, lap.peer), lap.share.copyTo(AGENT, desk.peer)]);
}, 15_000);

it("finishes taking a job in after a restart, and remembers who has it", async () => {
  vi.spyOn(lap, "adopt").mockRejectedValueOnce(new Error("the PC went off"));
  await expect(desk.share.move(AGENT, lap.peer)).rejects.toThrow("went off");
  lap.share = lap.open();
  await lap.share.start();
  await vi.waitFor(() => expect(lap.running).toBe(true));
  desk.share = desk.open();
  await desk.share.start();
  expectOneOwner(lap, desk);
});

it("keeps no settings file in the open when there is a keyring", async () => {
  const kept = new Map<string, string>();
  setSecretStore({
    kind: "keyring",
    get: (account) => kept.get(account) ?? null,
    set: (account, value) => Boolean(kept.set(account, value)),
    delete: (account) => void kept.delete(account),
  });
  await desk.share.copyTo(AGENT, lap.peer);
  expect([...kept.keys()]).toEqual([`job-copy/${AGENT}`]);
  const copy = path.join(lap.gangerHome, "sharing/copies", AGENT);
  expect(readdirSync(copy).toSorted()).toEqual(["chat", "job.json"]);
  expect(read(path.join(copy, "job.json"))).not.toMatch(/KEY=1|sign-in/);

  await desk.share.dropCopies(AGENT, [lap.peer]);
  expect(existsSync(copy)).toBe(false);
  expect(kept.size).toBe(0);
});
