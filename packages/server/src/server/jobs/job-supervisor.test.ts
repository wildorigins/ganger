import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import pino from "pino";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { JOB_LABELS } from "@ganger/protocol/jobs";
import type {
  AgentManagerEvent,
  AgentSubscriber,
  CreateConfigPolicy,
  ManagedAgent,
  PermissionPolicy,
} from "../agent/agent-manager.js";
import type { AgentStreamEvent } from "../agent/agent-sdk-types.js";
import { JobRecordStore } from "./job-records.js";
import { JobSupervisor, summariseForCheckpoint, usageTokens } from "./job-supervisor.js";

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
  }).trim();
}

class FakeAgentManager {
  subscriber: AgentSubscriber | null = null;
  policy: PermissionPolicy | null = null;
  createPolicy: CreateConfigPolicy | null = null;
  readonly setMode = vi.fn(async (_agentId: string, _modeId: string) => null);
  lastMessage: string | null = "I added the reminders setting. Next I'll wire the page.";
  readonly cancel = vi.fn(async () => ({}) as never);
  constructor(readonly agent: ManagedAgent) {}
  subscribe(callback: AgentSubscriber) {
    this.subscriber = callback;
    return () => {
      this.subscriber = null;
    };
  }
  getAgent(id: string) {
    return id === this.agent.id ? this.agent : null;
  }
  cancelAgentRun(agentId: string) {
    return this.cancel(agentId);
  }
  async getLastAssistantMessage() {
    return this.lastMessage;
  }
  setPermissionPolicy(policy: PermissionPolicy | null) {
    this.policy = policy;
  }
  setCreateConfigPolicy(policy: CreateConfigPolicy | null) {
    this.createPolicy = policy;
  }
  setAgentMode(agentId: string, modeId: string) {
    return this.setMode(agentId, modeId);
  }
  emitState() {
    this.subscriber?.({ type: "agent_state", agent: this.agent } as AgentManagerEvent);
  }
  emit(event: AgentStreamEvent) {
    this.subscriber?.({ type: "agent_stream", agentId: this.agent.id, event } as AgentManagerEvent);
  }
}

describe("JobSupervisor", () => {
  let repo: string;
  let home: string;
  let clock: Date;
  let manager: FakeAgentManager;
  let supervisor: JobSupervisor;

  async function settle(): Promise<void> {
    await supervisor.getState("a1");
  }

  beforeEach(() => {
    repo = mkdtempSync(path.join(os.tmpdir(), "ganger-job-repo-"));
    home = mkdtempSync(path.join(os.tmpdir(), "ganger-job-home-"));
    git(repo, "init", "-q", "-b", "main");
    writeFileSync(path.join(repo, "settings.js"), "start\n");
    git(repo, "add", "-A");
    git(repo, "commit", "-qm", "Start");
    clock = new Date("2026-11-14T10:38:00Z");
    manager = new FakeAgentManager({
      id: "a1",
      provider: "claude",
      cwd: repo,
      labels: {},
      internal: false,
      lifecycle: "running",
      pendingPermissions: new Map(),
    } as unknown as ManagedAgent);
    supervisor = new JobSupervisor({
      agentManager: manager as never,
      gangerHome: home,
      logger: pino({ level: "silent" }),
      now: () => clock,
      checkIntervalMs: 60 * 60_000,
    });
    supervisor.start();
  });

  afterEach(() => {
    supervisor.stop();
    rmSync(repo, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  });

  it("counts time and tokens and keeps a checkpoint for each turn that changed something", async () => {
    manager.emit({ type: "turn_started", provider: "claude" });
    await settle();
    writeFileSync(path.join(repo, "settings.js"), "reminders\n");
    clock = new Date("2026-11-14T10:42:00Z");
    manager.emit({
      type: "turn_completed",
      provider: "claude",
      usage: { inputTokens: 1_000, cachedInputTokens: 150_000, outputTokens: 4_000 },
    });
    await settle();
    manager.emit({ type: "turn_started", provider: "claude" });
    clock = new Date("2026-11-14T10:43:00Z");
    manager.emit({ type: "turn_completed", provider: "claude" });

    const state = await supervisor.getState("a1");
    expect(state.runningMs).toBe(5 * 60_000);
    expect(state.tokens).toBe(155_000);
    expect(state.checkpoints.map((checkpoint) => [checkpoint.kind, checkpoint.label])).toEqual([
      ["start", ""],
      ["turn", "I added the reminders setting"],
    ]);
    const saved = JSON.parse(readFileSync(path.join(home, "job-runs", "a1.json"), "utf8"));
    expect(saved.tokens).toBe(155_000);
  });

  it("keeps a job's checkpoints over a restart, beside the Jobs page's own file for it", async () => {
    const page = new JobRecordStore({ gangerHome: home, logger: pino({ level: "silent" }) });
    await page.load();
    manager.emit({ type: "turn_started", provider: "claude" });
    await settle();
    page.update("a1", (record) => ({ ...record, tokens: 7 }));
    await page.flush();
    supervisor.stop();
    supervisor = new JobSupervisor({
      agentManager: manager as never,
      gangerHome: home,
      logger: pino({ level: "silent" }),
    });
    expect((await supervisor.getState("a1")).checkpoints).toHaveLength(1);
  });

  it("names a checkpoint after the agent's commit", async () => {
    manager.emit({ type: "turn_started", provider: "claude" });
    await settle();
    writeFileSync(path.join(repo, "settings.js"), "page\n");
    git(repo, "commit", "-qam", "Settings page renders");
    manager.emit({ type: "turn_completed", provider: "claude" });
    const state = await supervisor.getState("a1");
    expect(state.checkpoints.at(-1)?.label).toBe("Settings page renders");
  });

  it("goes back to a checkpoint and saves where it was first", async () => {
    manager.emit({ type: "turn_started", provider: "claude" });
    await settle();
    writeFileSync(path.join(repo, "settings.js"), "changed\n");
    writeFileSync(path.join(repo, "extra.js"), "extra\n");
    manager.emit({ type: "turn_completed", provider: "claude" });
    const before = await supervisor.getState("a1");
    manager.agent.lifecycle = "idle";

    const state = await supervisor.restoreCheckpoint("a1", before.checkpoints[0]!.id);

    expect(readFileSync(path.join(repo, "settings.js"), "utf8")).toBe("start\n");
    expect(git(repo, "status", "--porcelain")).toBe("");
    expect(state.checkpoints.at(-1)).toMatchObject({
      kind: "restore",
      label: before.checkpoints[0]!.at,
    });
    await supervisor.restoreCheckpoint("a1", state.checkpoints.at(-1)!.id);
    expect(readFileSync(path.join(repo, "extra.js"), "utf8")).toBe("extra\n");
  });

  it("stops a job at its time limit and gives the next turn the full limit again", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      supervisor.stop();
      supervisor = new JobSupervisor({
        agentManager: manager as never,
        gangerHome: home,
        logger: pino({ level: "silent" }),
        now: () => clock,
        checkIntervalMs: 1_000,
      });
      supervisor.start();
      manager.agent.labels = { [JOB_LABELS.stopMinutes]: "10" };
      manager.emit({ type: "turn_started", provider: "claude" });
      await settle();
      clock = new Date("2026-11-14T10:47:00Z");
      await vi.advanceTimersByTimeAsync(1_000);
      expect(manager.cancel).not.toHaveBeenCalled();
      clock = new Date("2026-11-14T10:49:00Z");
      await vi.advanceTimersByTimeAsync(1_000);
      expect(manager.cancel).toHaveBeenCalledWith("a1");
      const state = await supervisor.getState("a1");
      expect(state.stopped).toEqual({ reason: "time", at: clock.toISOString() });
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves a job waiting for the user's answer running", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      supervisor.stop();
      supervisor = new JobSupervisor({
        agentManager: manager as never,
        gangerHome: home,
        logger: pino({ level: "silent" }),
        now: () => clock,
        checkIntervalMs: 1_000,
      });
      supervisor.start();
      manager.agent.labels = { [JOB_LABELS.stopMinutes]: "1" };
      manager.agent.pendingPermissions.set("p1", {} as never);
      manager.emit({ type: "turn_started", provider: "claude" });
      await settle();
      clock = new Date("2026-11-14T11:00:00Z");
      await vi.advanceTimersByTimeAsync(1_000);
      expect(manager.cancel).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the defaults a job started with, and its own labels win over them", async () => {
    supervisor.stop();
    let defaults = {
      permissions: {
        edit: "allowed",
        run: "allowed",
        install: "ask",
        commit: "allowed",
        push: "never",
      } as const,
      limits: { minutes: 30, tokens: 100_000 },
    };
    supervisor = new JobSupervisor({
      agentManager: manager as never,
      gangerHome: home,
      logger: pino({ level: "silent" }),
      now: () => clock,
      defaults: () => defaults,
    });
    supervisor.start();
    manager.emit({ type: "turn_started", provider: "claude" });
    await settle();
    defaults = { ...defaults, limits: { minutes: 90, tokens: 1 } };
    manager.agent.labels = { [JOB_LABELS.permission("push")]: "ask" };
    const state = await supervisor.getState("a1");
    expect(state.limits).toEqual({ minutes: 30, tokens: 100_000 });
    expect(state.permissions).toMatchObject({ run: "allowed", push: "ask" });
  });

  it("starts a job's Claude agent in Ask first while any level is not Allowed", () => {
    const config = { provider: "claude", cwd: repo, modeId: "auto" } as const;
    expect(manager.createPolicy?.(config, { workspaceId: undefined })).toEqual({
      ...config,
      modeId: "default",
    });
    const allowed = Object.fromEntries(
      ["edit", "run", "install", "commit", "push"].map((action) => [
        JOB_LABELS.permission(action as never),
        "allowed",
      ]),
    );
    expect(manager.createPolicy?.(config, { workspaceId: undefined, labels: allowed })).toBeNull();
    expect(
      manager.createPolicy?.(config, {
        workspaceId: undefined,
        labels: { "ganger-planner": "1" },
      }),
    ).toBeNull();
  });

  it("moves a running agent into the asking mode once, when its levels need it", async () => {
    Object.assign(manager.agent, { currentModeId: "auto" });
    manager.emitState();
    manager.emitState();
    await vi.waitFor(() => expect(manager.setMode).toHaveBeenCalledTimes(1));
    expect(manager.setMode).toHaveBeenCalledWith("a1", "default");
    Object.assign(manager.agent, { currentModeId: "default" });
    manager.emitState();
    expect(manager.setMode).toHaveBeenCalledTimes(1);
  });

  it("leaves the agent in a mode the user picked, until the job's levels change", async () => {
    supervisor.pickMode("a1", "acceptEdits");
    Object.assign(manager.agent, { currentModeId: "acceptEdits" });
    manager.emitState();
    expect(manager.setMode).not.toHaveBeenCalled();
    manager.agent.labels = { [JOB_LABELS.permission("edit")]: "ask" };
    manager.emitState();
    await vi.waitFor(() => expect(manager.setMode).toHaveBeenCalledWith("a1", "default"));
  });

  it("refuses a mode that would let through what the job never allows", () => {
    manager.agent.labels = { [JOB_LABELS.permission("push")]: "never" };
    expect(() => supervisor.pickMode("a1", "auto")).toThrow(/never push/);
    expect(() => supervisor.pickMode("a1", "acceptEdits")).not.toThrow();
    manager.agent.labels = { [JOB_LABELS.permission("push")]: "ask" };
    expect(() => supervisor.pickMode("a1", "auto")).not.toThrow();
  });

  it("answers permission requests from the job's levels", () => {
    const allow = manager.policy?.(manager.agent, {
      id: "p1",
      provider: "claude",
      name: "Edit",
      kind: "tool",
      detail: { type: "edit", filePath: path.join(repo, "settings.js") },
    });
    expect(allow).toEqual({ behavior: "allow" });
    const ask = manager.policy?.(manager.agent, {
      id: "p2",
      provider: "claude",
      name: "Bash",
      kind: "tool",
      detail: { type: "shell", command: "npm install date-fns" },
    });
    expect(ask).toBeNull();
  });
});

describe("usageTokens", () => {
  it("counts cached input once for each kind of provider", () => {
    expect(
      usageTokens("claude", { inputTokens: 10, cachedInputTokens: 100, outputTokens: 5 }),
    ).toBe(115);
    expect(
      usageTokens("codex", { inputTokens: 110, cachedInputTokens: 100, outputTokens: 5 }),
    ).toBe(115);
  });
});

describe("summariseForCheckpoint", () => {
  it("keeps the first sentence, short", () => {
    expect(summariseForCheckpoint("**Done.** The page renders.")).toBe("Done");
    expect(
      summariseForCheckpoint(
        "I moved the reminder settings into their own card and wired every toggle to the business record",
      ),
    ).toBe("I moved the reminder settings into their own card and wired...");
    expect(summariseForCheckpoint(null)).toBe("");
  });
});
