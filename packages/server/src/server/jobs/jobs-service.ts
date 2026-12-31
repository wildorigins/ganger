import type { Logger } from "pino";
import type { GangerJobCheck } from "@ganger/protocol/ganger-config-schema";
import { CHECKS_FAILED_LABEL, CHECKS_LABEL } from "@ganger/protocol/board";
import { CHECKS_RESULTS_LABEL } from "@ganger/protocol/job-review";
import type { AgentManager, AgentManagerEvent } from "../agent/agent-manager.js";
import type { AgentUsage } from "../agent/agent-sdk-types.js";
import { projectTimelineRows } from "../agent/timeline-projection.js";
import { readGangerConfig } from "../../utils/ganger-config-file.js";
import { inferRepoRootPathFromWorktreePath } from "../../utils/worktree.js";
import { isJobAgent, readTimeline, settleOutcome } from "./job-history.js";
import { JobChecks, runCheckInShell, type RunCheckCommand } from "./job-checks.js";
import { isJobMerged, readJobChanges, type JobChangeSnapshot } from "./job-git.js";
import { addFiles, capChat, JobRecordStore, type JobRecord } from "./job-records.js";
import { TemplateStore, type TemplateSchedules } from "./template-store.js";

export interface JobWorkspaceFacts {
  kind: "local_checkout" | "worktree" | "directory";
  baseBranch: string | null;
}

export interface JobsServiceDeps {
  gangerHome: string;
  logger: Logger;
  agentManager: Pick<AgentManager, "subscribe" | "getAgent" | "getTimelineRows" | "setLabels">;
  getWorkspace: (workspaceId: string) => Promise<JobWorkspaceFacts | null>;
  /** The workspace an agent belonged to, also after it is archived and unloaded. */
  getAgentWorkspaceId: (agentId: string) => Promise<string | null>;
  sendToAgent: (agentId: string, prompt: string) => Promise<void>;
  /** A finished job passed its checks, or has none, so its reviewer may start. */
  onReadyForReview?: (agentId: string) => void;
  schedules: TemplateSchedules;
  readChanges?: typeof readJobChanges;
  isMerged?: typeof isJobMerged;
  runCheck?: RunCheckCommand;
}

function turnTokens(usage: AgentUsage | undefined): number {
  return (usage?.inputTokens ?? 0) + (usage?.outputTokens ?? 0);
}

/** The project's own ganger.json, also for a job that works in a worktree of it. */
export async function readProjectChecks(cwd: string): Promise<GangerJobCheck[]> {
  const root = await inferRepoRootPathFromWorktreePath(cwd).catch(() => cwd);
  for (const candidate of new Set([root, cwd])) {
    const result = await readGangerConfig(candidate);
    const checks = result.ok ? result.config?.jobs?.checks : undefined;
    if (checks) return checks;
  }
  return [];
}

type TurnEnd = Extract<
  Extract<AgentManagerEvent, { type: "agent_stream" }>["event"],
  { type: "turn_completed" | "turn_failed" | "turn_canceled" }
>;

/**
 * Keeps a record of every job for the Jobs page: its chat, the files it changed, its tokens and
 * how it ended. It also runs the project's checks when a job's agent finishes, and owns templates.
 */
export class JobsService {
  readonly records: JobRecordStore;
  readonly templates: TemplateStore;
  private readonly deps: JobsServiceDeps;
  private readonly checks: JobChecks;
  private readonly readChanges: typeof readJobChanges;
  private readonly isMerged: typeof isJobMerged;
  private readonly pending = new Map<string, Promise<void>>();
  private readonly settledListeners = new Set<(agentId: string) => void>();
  private unsubscribe: (() => void) | null = null;

  constructor(deps: JobsServiceDeps) {
    this.deps = deps;
    this.records = new JobRecordStore({ gangerHome: deps.gangerHome, logger: deps.logger });
    this.templates = new TemplateStore({ gangerHome: deps.gangerHome, schedules: deps.schedules });
    this.readChanges = deps.readChanges ?? readJobChanges;
    this.isMerged = deps.isMerged ?? isJobMerged;
    this.checks = new JobChecks({
      logger: deps.logger,
      readChecks: readProjectChecks,
      runCommand: deps.runCheck ?? runCheckInShell,
      setLabels: (agentId, labels) => deps.agentManager.setLabels(agentId, labels),
      sendToAgent: deps.sendToAgent,
    });
  }

  async start(): Promise<void> {
    await this.records.load();
    this.unsubscribe = this.deps.agentManager.subscribe((event) => this.handleEvent(event));
  }

  async stop(): Promise<void> {
    this.unsubscribe?.();
    this.unsubscribe = null;
    await Promise.allSettled(this.pending.values());
    await this.records.flush();
  }

  /** Resolves once the work started by earlier events has been recorded. Tests wait on it. */
  async settled(): Promise<void> {
    while (this.pending.size > 0) await Promise.allSettled(this.pending.values());
  }

  /** True while a finished turn is still being recorded and the project's checks run. */
  isSettling(agentId: string): boolean {
    return this.pending.has(agentId);
  }

  onSettled(listener: (agentId: string) => void): () => void {
    this.settledListeners.add(listener);
    return () => this.settledListeners.delete(listener);
  }

  /** The user stopped the job while its checks ran, so they stop and nothing goes back to it. */
  async stopChecks(agentId: string): Promise<boolean> {
    if (!this.checks.isRunning(agentId)) return false;
    this.checks.forget(agentId);
    this.records.update(agentId, (record) => ({ ...record, lastTurn: "canceled" }));
    await this.deps.agentManager.setLabels(agentId, {
      [CHECKS_LABEL]: "",
      [CHECKS_FAILED_LABEL]: "",
      [CHECKS_RESULTS_LABEL]: "",
    });
    return true;
  }

  private handleEvent(event: AgentManagerEvent): void {
    if (event.type !== "agent_stream") return;
    const streamEvent = event.event;
    if (streamEvent.type === "turn_started") {
      this.checks.cancel(event.agentId);
      return;
    }
    if (
      streamEvent.type === "turn_completed" ||
      streamEvent.type === "turn_failed" ||
      streamEvent.type === "turn_canceled"
    ) {
      this.track(event.agentId, () => this.recordTurnEnd(event.agentId, streamEvent));
    }
  }

  /** One piece of work per job at a time, in the order the events came. */
  private track(agentId: string, work: () => Promise<void>): void {
    const previous = this.pending.get(agentId) ?? Promise.resolve();
    const next = previous
      .then(work)
      .catch((error) => this.deps.logger.warn({ err: error, agentId }, "Job record failed"));
    this.pending.set(agentId, next);
    void next.finally(() => {
      if (this.pending.get(agentId) !== next) return;
      this.pending.delete(agentId);
      for (const listener of this.settledListeners) listener(agentId);
    });
  }

  private async recordTurnEnd(agentId: string, event: TurnEnd): Promise<void> {
    const agent = this.deps.agentManager.getAgent(agentId);
    if (!agent || !isJobAgent({ labels: agent.labels, internal: agent.internal })) return;
    const rows = await this.deps.agentManager.getTimelineRows(agentId).catch(() => []);
    const timeline = readTimeline(
      projectTimelineRows({ rows, mode: "projected" }).map((entry) => entry.item),
    );
    const workspace = agent.workspaceId ? await this.deps.getWorkspace(agent.workspaceId) : null;
    const changes = await this.readChanges({
      cwd: agent.cwd,
      baseBranch: workspace?.kind === "worktree" ? workspace.baseBranch : null,
    }).catch(() => null);
    this.records.update(agentId, (record) =>
      applyTurn(record, { event, timeline, changes, lastError: agent.lastError ?? null }),
    );
    if (event.type === "turn_completed" && agent.pendingPermissions.size === 0) {
      const checks = await this.checks.runAfterTurn({ id: agentId, cwd: agent.cwd });
      if (checks === "passed" || checks === "none") this.deps.onReadyForReview?.(agentId);
    }
  }

  /** Settles how an archived job ended, reading from git whether its work was merged. */
  onAgentArchived(agentId: string): Promise<void> {
    this.checks.forget(agentId);
    const done = new Promise<void>((resolve) => {
      this.track(agentId, async () => {
        try {
          await this.settleArchived(agentId);
        } finally {
          resolve();
        }
      });
    });
    return done;
  }

  private async settleArchived(agentId: string): Promise<void> {
    const record = this.records.get(agentId);
    if (!record) return;
    const workspaceId = await this.deps.getAgentWorkspaceId(agentId);
    const workspace = workspaceId ? await this.deps.getWorkspace(workspaceId) : null;
    let merged: boolean | null = null;
    if (workspace?.kind === "worktree") {
      merged =
        record.headSha && record.repoRoot && workspace.baseBranch
          ? await this.isMerged({
              repoRoot: record.repoRoot,
              headSha: record.headSha,
              baseRef: record.baseRef,
              baseBranch: workspace.baseBranch,
              files: record.gitFiles,
            })
          : false;
    }
    const outcome = settleOutcome({ record, merged });
    this.records.update(agentId, (current) => ({ ...current, outcome }));
    await this.records.flush();
  }
}

const LAST_TURN = {
  turn_completed: "completed",
  turn_failed: "failed",
  turn_canceled: "canceled",
} as const satisfies Record<TurnEnd["type"], JobRecord["lastTurn"]>;

export function applyTurn(
  record: JobRecord,
  input: {
    event: TurnEnd;
    timeline: ReturnType<typeof readTimeline>;
    changes: JobChangeSnapshot | null;
    lastError: string | null;
  },
): JobRecord {
  const { chat, chars } = capChat(input.timeline.chat);
  const lastTurn = LAST_TURN[input.event.type];
  const withFiles = addFiles(record, [...input.timeline.files, ...(input.changes?.files ?? [])]);
  return {
    ...withFiles,
    chat,
    chatChars: chars,
    userMessages: chat.filter((entry) => entry.role === "user").length,
    tokens:
      record.tokens + (input.event.type === "turn_completed" ? turnTokens(input.event.usage) : 0),
    changes: input.changes
      ? { added: input.changes.added, removed: input.changes.removed }
      : record.changes,
    gitFiles: input.changes?.files ?? record.gitFiles,
    headSha: input.changes?.headSha ?? record.headSha,
    baseRef: input.changes?.baseRef ?? record.baseRef,
    repoRoot: input.changes?.repoRoot ?? record.repoRoot,
    lastTurn,
    lastError: input.event.type === "turn_failed" ? input.event.error : input.lastError,
  };
}
