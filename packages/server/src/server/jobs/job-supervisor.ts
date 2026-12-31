import { isChatAgent } from "@ganger/protocol/agent-labels";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { Logger } from "pino";
import { z } from "zod";
import {
  DEFAULT_JOB_DEFAULTS,
  readJobLimits,
  readJobPermissions,
  type JobCheckpoint,
  type JobDefaults,
  type JobState,
} from "@ganger/protocol/jobs";
import type { AgentProvider, AgentUsage } from "../agent/agent-sdk-types.js";
import type { AgentManager, AgentManagerEvent, ManagedAgent } from "../agent/agent-manager.js";
import { writeFileAtomic } from "../atomic-file.js";
import type { RunGitCommand } from "../../utils/run-git-command.js";
import {
  newCheckpointId,
  readCheckpointTree,
  readCommitSubject,
  restoreFolderSnapshot,
  takeFolderSnapshot,
} from "./job-checkpoints.js";
import { decideJobPermission } from "./job-permission-policy.js";
import { askingModeFor, jobNeedsAsking, neverActionsOpenIn } from "./job-modes.js";
import { JobReviews } from "./job-reviews.js";

/** The short-lived agent that writes a plan; it is not a job. */
const PLANNER_LABEL = "ganger-planner";
const CHECK_INTERVAL_MS = 15_000;
const LABEL_LENGTH = 60;

const StoredCheckpointSchema = z.object({
  id: z.string(),
  at: z.string(),
  kind: z.enum(["start", "turn", "restore"]),
  label: z.string(),
  head: z.string().nullable(),
  tree: z.string(),
});
type StoredCheckpoint = z.infer<typeof StoredCheckpointSchema>;

const JobRecordSchema = z.object({
  agentId: z.string(),
  runningMs: z.number(),
  turnStartedAt: z.string().nullable(),
  tokens: z.number(),
  stopped: z.object({ reason: z.enum(["time", "tokens"]), at: z.string() }).nullable(),
  /** Where the limits count from: the job's start, or the last time it stopped by itself. */
  limitBase: z.object({ runningMs: z.number(), tokens: z.number() }),
  checkpoints: z.array(StoredCheckpointSchema),
  /** The defaults when the job started; later changes to the defaults leave it alone. */
  defaults: z
    .object({
      permissions: z.record(z.string(), z.enum(["allowed", "ask", "never"])),
      limits: z.object({ minutes: z.number(), tokens: z.number() }),
    })
    .optional(),
});
type JobRecord = z.infer<typeof JobRecordSchema>;

type SupervisedAgentManager = Pick<
  AgentManager,
  | "subscribe"
  | "getAgent"
  | "cancelAgentRun"
  | "getLastAssistantMessage"
  | "setPermissionPolicy"
  | "setCreateConfigPolicy"
  | "setAgentMode"
  | "createAgent"
  | "setLabels"
>;

export interface JobSupervisorOptions {
  agentManager: SupervisedAgentManager;
  gangerHome: string;
  logger: Logger;
  now?: () => Date;
  git?: RunGitCommand;
  checkIntervalMs?: number;
  /** Sends a prompt to an agent; without it, jobs that ask for a review are not reviewed. */
  runPrompt?: (agentId: string, prompt: string) => Promise<void>;
  /** A turn ended, and the job's checkpoint for it, if it changed anything, is saved. */
  onTurnSaved?: (agentId: string) => void;
  /** A review started or ended in a way no agent's own state shows. */
  onReviewChanged?: () => void;
  /** The levels and limits a job has until it sets its own, read each time they are needed. */
  defaults?: () => JobDefaults;
}

// OpenAI-style usage counts cached input inside the input total; Anthropic-style keeps it apart.
const CACHED_INSIDE_INPUT = new Set<AgentProvider>(["codex"]);

export function usageTokens(provider: AgentProvider, usage: AgentUsage | undefined): number {
  if (!usage) return 0;
  const cached = CACHED_INSIDE_INPUT.has(provider) ? 0 : (usage.cachedInputTokens ?? 0);
  return (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0) + cached;
}

/** The first sentence of what the agent said, short enough for one line. */
export function summariseForCheckpoint(text: string | null): string {
  const firstLine =
    text
      ?.trim()
      .split("\n")[0]
      ?.replace(/[*_`#>]/g, "")
      .trim() ?? "";
  const sentence = firstLine.split(/(?<=[.!?])\s/)[0]?.replace(/[.:]$/, "") ?? "";
  if (sentence.length <= LABEL_LENGTH) return sentence;
  const cut = sentence.slice(0, LABEL_LENGTH);
  const lastSpace = cut.lastIndexOf(" ");
  return `${cut.slice(0, lastSpace > 30 ? lastSpace : LABEL_LENGTH)}...`;
}

function isJob(agent: ManagedAgent): boolean {
  return !agent.internal && !agent.labels[PLANNER_LABEL] && !isChatAgent(agent.labels);
}

function emptyRecord(agentId: string): JobRecord {
  return {
    agentId,
    runningMs: 0,
    turnStartedAt: null,
    tokens: 0,
    stopped: null,
    limitBase: { runningMs: 0, tokens: 0 },
    checkpoints: [],
  };
}

/** Null for a job seen for the first time, which has no record yet. */
async function readRecord(file: string): Promise<JobRecord | null> {
  try {
    const parsed = JobRecordSchema.safeParse(JSON.parse(await fs.readFile(file, "utf8")));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function toPublicCheckpoint(checkpoint: StoredCheckpoint): JobCheckpoint {
  return {
    id: checkpoint.id,
    at: checkpoint.at,
    kind: checkpoint.kind,
    label: checkpoint.label,
    head: checkpoint.head,
  };
}

/**
 * Looks after every job's agent: what it has used (time and tokens), its checkpoints, stopping it
 * at its limits, and answering permission requests from the job's own levels.
 */
export class JobSupervisor {
  private readonly agentManager: SupervisedAgentManager;
  private readonly dir: string;
  private readonly legacyDir: string;
  private readonly logger: Logger;
  private readonly now: () => Date;
  private readonly git: RunGitCommand | undefined;
  private readonly checkIntervalMs: number;
  private readonly defaults: () => JobDefaults;
  private readonly reviews: JobReviews | null;
  private readonly onTurnSaved: ((agentId: string) => void) | undefined;
  private readonly records = new Map<string, JobRecord>();
  private readonly queues = new Map<string, Promise<unknown>>();
  /** Tokens the running turn has reported so far, before the turn's own total arrives. */
  private readonly turnUsage = new Map<string, number>();
  private readonly notGit = new Set<string>();
  private readonly switchingMode = new Set<string>();
  /** Switches already tried, so a provider that refuses a mode is not asked again and again. */
  private readonly triedModes = new Set<string>();
  /** The mode the user picked in the job's chat, and the levels the job had when they did. */
  private readonly pickedModes = new Map<string, { modeId: string; levels: string }>();
  private unsubscribe: (() => void) | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(options: JobSupervisorOptions) {
    this.agentManager = options.agentManager;
    // Not "jobs": the Jobs page keeps its own file for each job there, under the same name.
    this.dir = path.join(options.gangerHome, "job-runs");
    this.legacyDir = path.join(options.gangerHome, "jobs");
    this.logger = options.logger.child({ module: "job-supervisor" });
    this.now = options.now ?? (() => new Date());
    this.git = options.git;
    this.checkIntervalMs = options.checkIntervalMs ?? CHECK_INTERVAL_MS;
    this.defaults = options.defaults ?? (() => DEFAULT_JOB_DEFAULTS);
    this.onTurnSaved = options.onTurnSaved;
    this.reviews = options.runPrompt
      ? new JobReviews(
          options.agentManager,
          options.runPrompt,
          this.logger,
          options.onReviewChanged,
        )
      : null;
  }

  /** The job's checks passed, or it has none: its reviewer, if it asked for one, may start. */
  readyForReview(agentId: string): void {
    const agent = this.agentManager.getAgent(agentId);
    if (agent) this.reviews?.onReadyForReview(agent);
  }

  isReviewUnderWay(agentId: string): boolean {
    return this.reviews?.isUnderWay(agentId) ?? false;
  }

  /** Why Ganger itself stopped the job, such as its time limit; null when it did not. */
  stoppedBecause(agentId: string): string | null {
    return this.records.get(agentId)?.stopped?.reason ?? null;
  }

  /**
   * The user picked a mode for a job's agent, so it stays where they put it until the job's levels
   * change. A mode that would let through what the job never allows is refused.
   */
  pickMode(agentId: string, modeId: string): void {
    const agent = this.agentManager.getAgent(agentId);
    if (!agent || !isJob(agent)) return;
    const permissions = readJobPermissions(agent.labels, this.defaultsFor(agentId).permissions);
    const open = neverActionsOpenIn(agent.provider, modeId, permissions);
    if (open.length > 0) {
      throw new Error(
        `This job is set to never ${open.join(" or ")}, and this mode doesn't ask first. Change that in the job's details, then pick it again.`,
      );
    }
    this.pickedModes.set(agentId, { modeId, levels: JSON.stringify(permissions) });
  }

  start(): void {
    this.agentManager.setPermissionPolicy((agent, request) => {
      if (!isJob(agent)) return null;
      return (
        decideJobPermission({
          request,
          labels: agent.labels,
          cwd: agent.cwd,
          defaults: this.defaultsFor(agent.id).permissions,
        })?.response ?? null
      );
    });
    this.agentManager.setCreateConfigPolicy((config, options) => {
      if (options.labels?.[PLANNER_LABEL] || isChatAgent(options.labels)) return null;
      const permissions = readJobPermissions(options.labels, this.defaults().permissions);
      if (!jobNeedsAsking(permissions)) return null;
      const modeId = askingModeFor(config.provider, config.modeId);
      return modeId ? { ...config, modeId } : null;
    });
    this.unsubscribe = this.agentManager.subscribe((event) => this.onEvent(event), {
      replayState: false,
    });
    this.timer = setInterval(() => void this.checkLimits(), this.checkIntervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    this.agentManager.setPermissionPolicy(null);
    this.agentManager.setCreateConfigPolicy(null);
    this.unsubscribe?.();
    this.unsubscribe = null;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async getState(agentId: string): Promise<JobState> {
    return this.enqueue(agentId, async () => this.toState(await this.load(agentId)));
  }

  /** The job's time, tokens and checkpoints, to go with it to another PC. */
  async exportRecord(agentId: string): Promise<unknown> {
    return this.enqueue(agentId, async () => structuredClone(await this.load(agentId)));
  }

  /** Takes in a job's record from another PC. Its checkpoints' commits are already here. */
  async importRecord(agentId: string, value: unknown): Promise<void> {
    const parsed = JobRecordSchema.safeParse(value);
    const record = parsed.success ? parsed.data : emptyRecord(agentId);
    await this.enqueue(agentId, async () => {
      this.records.set(agentId, { ...record, agentId, turnStartedAt: null });
      await this.save(this.records.get(agentId)!);
    });
  }

  /** Puts the job's folder back as it was at a checkpoint, saving where it is now first. */
  async restoreCheckpoint(agentId: string, checkpointId: string): Promise<JobState> {
    const agent = this.agentManager.getAgent(agentId);
    if (!agent) throw new Error("This job is not loaded.");
    if (agent.lifecycle === "running") await this.agentManager.cancelAgentRun(agentId);
    return this.enqueue(agentId, async () => {
      const record = await this.load(agentId);
      const target = record.checkpoints.find((checkpoint) => checkpoint.id === checkpointId);
      if (!target) throw new Error("That checkpoint is gone.");
      await this.addCheckpoint(record, agent.cwd, { kind: "restore", label: target.at });
      const tree = await readCheckpointTree({
        cwd: agent.cwd,
        agentId,
        checkpointId: target.id,
        git: this.git,
      });
      await restoreFolderSnapshot({ cwd: agent.cwd, head: target.head, tree, git: this.git });
      await this.save(record);
      return this.toState(record);
    });
  }

  private onEvent(event: AgentManagerEvent): void {
    if (event.type === "agent_state") {
      this.keepAskingMode(event.agent);
      return;
    }
    if (event.type !== "agent_stream") return;
    const agent = this.agentManager.getAgent(event.agentId);
    if (!agent || !isJob(agent)) return;
    const stream = event.event;
    // Read the clock when the event arrives, not when its turn in the queue comes.
    const at = this.now();
    switch (stream.type) {
      case "turn_started":
        this.turnUsage.delete(agent.id);
        void this.track(agent, (record) => this.onTurnStarted(record, agent, at));
        return;
      case "usage_updated": {
        const tokens = usageTokens(agent.provider, stream.usage);
        if (tokens > 0) this.turnUsage.set(agent.id, tokens);
        return;
      }
      case "turn_completed":
      case "turn_failed":
      case "turn_canceled": {
        const reported = stream.type === "turn_completed" ? stream.usage : undefined;
        const tokens = usageTokens(agent.provider, reported) || (this.turnUsage.get(agent.id) ?? 0);
        this.turnUsage.delete(agent.id);
        void this.track(agent, (record) => this.onTurnEnded(record, agent, tokens, at));
        if (stream.type === "turn_completed") this.reviews?.onTurnCompleted(agent);
        return;
      }
      default:
        return;
    }
  }

  /**
   * Moves a job's agent into the mode where it asks before acting whenever its levels need that,
   * for instance after the user sets an action to Ask first, or the agent was started elsewhere.
   */
  private keepAskingMode(agent: ManagedAgent): void {
    if (!isJob(agent) || this.switchingMode.has(agent.id)) return;
    if (agent.lifecycle === "initializing" || agent.lifecycle === "closed") return;
    const permissions = readJobPermissions(agent.labels, this.defaultsFor(agent.id).permissions);
    if (!jobNeedsAsking(permissions)) return;
    const modeId = askingModeFor(agent.provider, agent.currentModeId);
    if (!modeId) return;
    const picked = this.pickedModes.get(agent.id);
    if (picked?.modeId === agent.currentModeId && picked?.levels === JSON.stringify(permissions)) {
      return;
    }
    const attempt = `${agent.id}:${agent.currentModeId ?? ""}:${modeId}`;
    if (this.triedModes.has(attempt)) return;
    this.triedModes.add(attempt);
    this.switchingMode.add(agent.id);
    void this.agentManager
      .setAgentMode(agent.id, modeId)
      .catch((error) => {
        this.logger.warn({ err: error, agentId: agent.id, modeId }, "A job's agent kept its mode");
      })
      .finally(() => this.switchingMode.delete(agent.id));
  }

  private async onTurnStarted(record: JobRecord, agent: ManagedAgent, at: Date): Promise<void> {
    if (!record.defaults) record.defaults = this.defaults();
    if (!record.turnStartedAt) record.turnStartedAt = at.toISOString();
    record.stopped = null;
    if (record.checkpoints.length === 0) {
      await this.addCheckpoint(record, agent.cwd, { kind: "start", label: "" });
    }
  }

  private async onTurnEnded(
    record: JobRecord,
    agent: ManagedAgent,
    tokens: number,
    at: Date,
  ): Promise<void> {
    if (record.turnStartedAt) {
      const started = Date.parse(record.turnStartedAt);
      record.runningMs += Math.max(0, at.getTime() - started);
      record.turnStartedAt = null;
    }
    record.tokens += tokens;
    await this.addCheckpoint(record, agent.cwd, { kind: "turn", label: null });
    this.onTurnSaved?.(agent.id);
  }

  /** Runs a change to one job's record after the ones before it, then saves it. */
  private async track(
    agent: ManagedAgent,
    change: (record: JobRecord) => Promise<void>,
  ): Promise<void> {
    await this.enqueue(agent.id, async () => {
      const record = await this.load(agent.id);
      await change(record);
      await this.save(record);
    }).catch((error) => {
      this.logger.warn({ err: error, agentId: agent.id }, "Job bookkeeping failed");
    });
  }

  private enqueue<T>(agentId: string, run: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(agentId) ?? Promise.resolve();
    const next = previous.then(run, run);
    const settled = next.catch(() => undefined);
    this.queues.set(agentId, settled);
    void settled.finally(() => {
      if (this.queues.get(agentId) === settled) this.queues.delete(agentId);
    });
    return next;
  }

  /**
   * Saves the folder as a checkpoint, unless nothing changed since the last one. A label of null
   * asks for one: the agent's commit message when it committed, else its own summary.
   */
  private async addCheckpoint(
    record: JobRecord,
    cwd: string,
    input: { kind: StoredCheckpoint["kind"]; label: string | null },
  ): Promise<void> {
    if (this.notGit.has(cwd)) return;
    const id = newCheckpointId();
    let snapshot;
    try {
      snapshot = await takeFolderSnapshot({
        cwd,
        agentId: record.agentId,
        checkpointId: id,
        git: this.git,
      });
    } catch (error) {
      this.notGit.add(cwd);
      this.logger.info({ err: error, cwd }, "No checkpoints for a job outside a git repository");
      return;
    }
    const last = record.checkpoints.at(-1);
    if (
      input.kind === "turn" &&
      last &&
      last.head === snapshot.head &&
      last.tree === snapshot.tree
    ) {
      return;
    }
    let label = input.label;
    if (label === null) {
      const committed = snapshot.head && snapshot.head !== last?.head;
      label = committed
        ? ((await readCommitSubject({ cwd, head: snapshot.head!, git: this.git })) ?? "")
        : summariseForCheckpoint(await this.agentManager.getLastAssistantMessage(record.agentId));
    }
    record.checkpoints.push({
      id,
      at: this.now().toISOString(),
      kind: input.kind,
      label,
      head: snapshot.head,
      tree: snapshot.tree,
    });
  }

  private async checkLimits(): Promise<void> {
    const now = this.now();
    for (const [agentId, record] of this.records) {
      if (!record.turnStartedAt) continue;
      const agent = this.agentManager.getAgent(agentId);
      if (!agent || agent.lifecycle !== "running") continue;
      // A job waiting for the user's answer is not running away; stopping it would lose the question.
      if (agent.pendingPermissions.size > 0) continue;
      const limits = readJobLimits(agent.labels, this.defaultsFor(agentId).limits);
      const runningMs = record.runningMs + (now.getTime() - Date.parse(record.turnStartedAt));
      const tokens = record.tokens + (this.turnUsage.get(agentId) ?? 0);
      const overTime = runningMs - record.limitBase.runningMs >= limits.minutes * 60_000;
      const overTokens = tokens - record.limitBase.tokens >= limits.tokens;
      if (!overTime && !overTokens) continue;
      await this.stopAtLimit(agent, overTime ? "time" : "tokens", { runningMs, tokens });
    }
  }

  private async stopAtLimit(
    agent: ManagedAgent,
    reason: "time" | "tokens",
    used: { runningMs: number; tokens: number },
  ): Promise<void> {
    this.logger.info({ agentId: agent.id, reason }, "Stopping a job at its limit");
    try {
      await this.agentManager.cancelAgentRun(agent.id);
    } catch (error) {
      this.logger.warn({ err: error, agentId: agent.id }, "A job did not stop at its limit");
      return;
    }
    await this.track(agent, async (record) => {
      record.stopped = { reason, at: this.now().toISOString() };
      // The next turn the user starts gets the full limit again.
      record.limitBase = used;
    });
  }

  private toState(record: JobRecord): JobState {
    const labels = this.agentManager.getAgent(record.agentId)?.labels;
    const defaults = this.defaultsFor(record.agentId);
    return {
      permissions: readJobPermissions(labels, defaults.permissions),
      limits: readJobLimits(labels, defaults.limits),
      agentId: record.agentId,
      runningMs: record.runningMs,
      turnStartedAt: record.turnStartedAt,
      tokens: record.tokens,
      stopped: record.stopped,
      checkpoints: record.checkpoints.map(toPublicCheckpoint),
    };
  }

  private defaultsFor(agentId: string): JobDefaults {
    const kept = this.records.get(agentId)?.defaults;
    if (!kept) return this.defaults();
    return {
      permissions: { ...this.defaults().permissions, ...kept.permissions },
      limits: kept.limits,
    };
  }

  private filePath(agentId: string): string {
    return path.join(this.dir, `${agentId}.json`);
  }

  private async load(agentId: string): Promise<JobRecord> {
    const cached = this.records.get(agentId);
    if (cached) return cached;
    const record =
      (await readRecord(this.filePath(agentId))) ??
      // COMPAT(jobRunsFolder): added in v0.16.0, remove after 2027-07-01. It was kept in "jobs".
      (await readRecord(path.join(this.legacyDir, `${agentId}.json`))) ??
      emptyRecord(agentId);
    // A turn that was running when the daemon stopped has ended; its time is not known.
    const agent = this.agentManager.getAgent(agentId);
    if (record.turnStartedAt && agent?.lifecycle !== "running") record.turnStartedAt = null;
    this.records.set(agentId, record);
    return record;
  }

  private async save(record: JobRecord): Promise<void> {
    await writeFileAtomic(this.filePath(record.agentId), `${JSON.stringify(record, null, 2)}\n`);
  }
}
