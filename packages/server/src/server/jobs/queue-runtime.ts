import { setTimeout as delay } from "node:timers/promises";
import type { Logger } from "pino";
import type { DaemonClient } from "@ganger/client/internal/daemon-client";
import {
  jobsBeingReviewed,
  PLAN_LABELS,
  PLANNER_LABEL,
  REVIEWER_LABEL,
  type BoardAgent,
} from "@ganger/protocol/board";
import {
  jobWorkspaceRequest,
  planPercentFrom,
  type RunnerPolicy,
} from "@ganger/protocol/planned-jobs";
import type { UsageReportEntry } from "@ganger/protocol/messages";
import type { JobDefaultsSettings } from "@ganger/protocol/settings-pages";
import type { AgentManager } from "../agent/agent-manager.js";
import type { AgentStorage, StoredAgentRecord } from "../agent/agent-storage.js";
import type { JobBoard } from "./job-board.js";
import { JobQueue, StartCutOffError, type KeptJob } from "./job-queue.js";
import type { JobsService } from "./jobs-service.js";

const USAGE_FRESH_MS = 60_000;
const START_WAIT_MS = 60_000;

export interface QueueRuntimeOptions {
  gangerHome: string;
  serverId: string;
  logger: Logger;
  client: () => Promise<DaemonClient>;
  board: JobBoard;
  jobs: () => Pick<JobsService, "stopChecks">;
  agentManager: Pick<AgentManager, "listAgents" | "getAgent" | "cancelAgentRun">;
  agentStorage: Pick<AgentStorage, "listAll" | "get">;
  jobDefaults: () => JobDefaultsSettings;
}

function archivedPart(record: StoredAgentRecord): BoardAgent {
  return {
    id: record.id,
    status: "closed",
    turn: { phase: "idle" },
    createdAt: new Date(record.createdAt),
    lastActivityAt: new Date(record.updatedAt),
    archivedAt: new Date(record.archivedAt ?? record.updatedAt),
    labels: record.labels,
  };
}

/** The queue with what it needs from the running daemon, and the user's Stop all. */
export function createQueueRuntime(options: QueueRuntimeOptions) {
  const { agentManager, agentStorage, board } = options;
  let usage: { at: number; reports: UsageReportEntry[] } = { at: 0, reports: [] };

  async function readUsage(): Promise<UsageReportEntry[]> {
    if (Date.now() - usage.at < USAGE_FRESH_MS) return usage.reports;
    const client = await options.client();
    // A plan whose usage can't be read never held a job back in the app either.
    const reports = await client
      .listUsageReports()
      .then((result) => result.reports)
      .catch(() => []);
    usage = { at: Date.now(), reports };
    return reports;
  }

  async function policy(): Promise<RunnerPolicy> {
    const settings = options.jobDefaults();
    const reports = settings.pausePlanAtPercent < 100 ? await readUsage() : [];
    return {
      maxRunning: settings.maxRunningAgents,
      pauseAtPercent: settings.pausePlanAtPercent,
      fallbackProvider: settings.fallbackProvider,
      planPercent: planPercentFrom(reports),
    };
  }

  async function agents(): Promise<readonly BoardAgent[]> {
    const entries = board.entries();
    const reviewed = jobsBeingReviewed(entries);
    const archived = (await agentStorage.listAll()).filter(
      (record) => record.archivedAt && record.labels[PLAN_LABELS.plan],
    );
    return [
      ...entries.map((entry) =>
        Object.assign({}, entry, {
          unfinished: entry.lastTurn !== "completed" || entry.settling || reviewed.has(entry.id),
        }),
      ),
      ...archived.map(archivedPart),
    ];
  }

  async function exists(agentId: string): Promise<boolean> {
    return Boolean(agentManager.getAgent(agentId) ?? (await agentStorage.get(agentId)));
  }

  async function startJob(job: KeptJob): Promise<void> {
    if (await exists(job.agentId)) return;
    const client = await options.client();
    const request = jobWorkspaceRequest(job);
    const result = await client
      .createWorkspace({
        ...request,
        agent: { ...request.agent, agentId: job.agentId },
        // An app that ran this job's plan itself used the same key, so it can't start twice.
        idempotencyKey: job.attempt === 0 ? job.id : `${job.id}:${job.attempt}`,
      })
      .catch((error: unknown) => ({
        error: error instanceof Error ? error.message : String(error),
        creation: undefined,
      }));
    if (!result.error) return;
    if (result.error.includes("workspace_request_key_conflict")) return;
    if (await exists(job.agentId)) return;
    const uncertain =
      result.creation?.outcomeUnknown === true || result.error.includes("outcome_unknown");
    throw uncertain ? new StartCutOffError(result.error) : new Error(result.error);
  }

  const queue = new JobQueue({
    gangerHome: options.gangerHome,
    serverId: options.serverId,
    logger: options.logger,
    board,
    agents,
    policy,
    startJob,
  });

  async function stopAgent(agentId: string): Promise<boolean> {
    const checks = await options.jobs().stopChecks(agentId);
    const run = await agentManager.cancelAgentRun(agentId);
    return checks || run.status !== "not_running";
  }

  /**
   * Stops every agent and pauses new jobs, or the queue and the schedules would fill the slots
   * again at once. Reviewers and planners stop too, but only jobs and chats count as stopped.
   */
  async function stopAll(): Promise<number> {
    await queue.setPaused(true);
    const stopped = await stopRunning();
    // A job caught between its new branch and its first turn has no agent to stop until now.
    await Promise.race([queue.settled(), delay(START_WAIT_MS, undefined, { ref: false })]);
    for (const id of await stopRunning()) stopped.add(id);
    return stopped.size;
  }

  async function stopRunning(): Promise<Set<string>> {
    const running = agentManager.listAgents();
    const results = await Promise.all(
      running.map((agent) =>
        stopAgent(agent.id).catch((error: unknown) => {
          options.logger.warn({ err: error, agentId: agent.id }, "An agent did not stop");
          return false;
        }),
      ),
    );
    return new Set(
      running
        .filter((agent, index) => results[index] && !isHelper(agent.labels))
        .map((agent) => agent.id),
    );
  }

  return { queue, stopAll, stopAgent };
}

function isHelper(labels: Record<string, string>): boolean {
  return Boolean(labels[PLANNER_LABEL] || labels[REVIEWER_LABEL]);
}

export type QueueRuntime = ReturnType<typeof createQueueRuntime>;
