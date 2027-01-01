import { isChatAgent } from "@ganger/protocol/agent-labels";
import { agentNameFor } from "@ganger/protocol/agent-names";
import {
  boardColumnForAgent,
  CHECKS_FAILED_LABEL,
  jobsBeingReviewed,
  readPart,
  type BoardColumnId,
} from "@ganger/protocol/board";
import { describeJobActivity } from "@ganger/protocol/job-activity";
import { readProjectCheckResults } from "@ganger/protocol/job-review";
import { networkRequestHost } from "@ganger/protocol/network-request";
import type { QueuedJob } from "@ganger/protocol/job-queue";
import type { AgentTimelineItem } from "../agent/agent-sdk-types.js";
import type { BoardEntry, JobBoard } from "../jobs/job-board.js";
import type { JobRecord } from "../jobs/job-records.js";
import { questionOf, type OpenForms } from "./questions.js";
import {
  clip,
  type PhoneChecks,
  type PhoneJob,
  type PhoneJobState,
  type PhoneNamed,
  type PhoneNetworkAsk,
  type PhoneSnapshot,
} from "./phone-types.js";

const TITLE_LIMIT = 300;
const ERROR_LIMIT = 2000;
const MAX_JOBS_PER_LIST = 200;

/** The words of `board.activity`, which on the PC the app translates. */
const ACTIVITY: Record<string, string> = {
  testingInBrowser: "Testing in the browser",
  runningTests: "Running the tests",
  runningCommand: "Running a command",
  readingFiles: "Reading files",
  editingFiles: "Editing files",
  readingWebPage: "Reading a web page",
  delegating: "Working with a helper",
  planning: "Planning",
  writing: "Writing",
  thinking: "Thinking",
  working: "Working",
};

const STOPPED_BY_LIMIT: Record<string, string> = {
  time: "Stopped at its time limit",
  tokens: "Stopped at its token limit",
};

const STATE_OF: Record<BoardColumnId, PhoneJobState> = {
  "needs-you": "needs_you",
  review: "review",
  working: "working",
  "up-next": "up_next",
};

export interface Directory {
  projects: PhoneNamed[];
  project: string | null;
  agents: PhoneNamed[];
  agent: string | null;
}

export interface JobViewDeps {
  board: Pick<JobBoard, "conversations" | "columnOf" | "entries">;
  queue: { view(): { paused: boolean; jobs: readonly QueuedJob[] } };
  record: (agentId: string) => JobRecord | null;
  stoppedBecause: (agentId: string) => string | null;
  lastItem: (agentId: string) => AgentTimelineItem | null;
  /** When an agent stops waiting for the answer about an address; null once it has. */
  holdUntil: (agentId: string, host: string) => number | null;
  forms: OpenForms;
}

export function stateOf(
  board: JobViewDeps["board"],
  entry: BoardEntry,
  reviewed?: Set<string>,
): PhoneJobState {
  const state = STATE_OF[board.columnOf(entry, reviewed)];
  if (isChatAgent(entry.labels)) return state === "review" ? "idle" : state;
  return state === "review" && entry.stopped ? "stopped" : state;
}

function checksOf(entry: BoardEntry): PhoneChecks {
  const results = readProjectCheckResults(entry.labels);
  if (!results) return "none";
  if (results.some((check) => check.state === "running")) return "running";
  return results.some((check) => check.state === "failed") ? "failed" : "passed";
}

function filesOf(record: JobRecord | null): number | null {
  if (!record) return null;
  return record.changes ? record.gitFiles.length : record.files.length;
}

export class JobView {
  constructor(private readonly deps: JobViewDeps) {}

  networkAsk(entry: BoardEntry): PhoneNetworkAsk | null {
    for (const request of entry.agent.pendingPermissions) {
      const host = networkRequestHost(request);
      if (!host) continue;
      const until = this.deps.holdUntil(entry.id, host);
      const holdUntil = until ? new Date(until).toISOString() : null;
      return { requestId: request.id, host, holdUntil };
    }
    return null;
  }

  job(entry: BoardEntry, agents: readonly PhoneNamed[], reviewed?: Set<string>): PhoneJob {
    const { deps } = this;
    const { agent } = entry;
    const state = stateOf(deps.board, entry, reviewed);
    const part = readPart(entry.labels);
    const pending = agent.pendingPermissions.find((request) => !networkRequestHost(request));
    return {
      id: entry.id,
      title: clip(agent.title?.trim() || "Untitled job", TITLE_LIMIT),
      project: entry.projectName ?? "",
      agent: agent.provider,
      agentName: nameOf(agent.provider, agents),
      state,
      since: (boardColumnForAgent(entry).since ?? entry.lastActivityAt).toISOString(),
      part: part && part.total > 1 ? part : null,
      line: state === "working" ? this.line(entry) : null,
      question: pending ? questionOf(pending, deps.forms) : null,
      network: this.networkAsk(entry),
      error: this.error(entry, state),
      files: filesOf(deps.record(entry.id)),
      checks: checksOf(entry),
      waitsFor: [],
      chat: isChatAgent(entry.labels),
    };
  }

  queued(job: QueuedJob, agents: readonly PhoneNamed[]): PhoneJob {
    return {
      id: job.agentId,
      title: clip(job.title, TITLE_LIMIT),
      project: job.projectName,
      agent: job.provider,
      agentName: nameOf(job.provider, agents),
      state: "up_next",
      since: job.createdAt,
      part: job.parts > 1 ? { index: job.part, total: job.parts } : null,
      line: null,
      question: null,
      network: null,
      error: job.error ? clip(job.error, ERROR_LIMIT) : null,
      files: null,
      checks: "none",
      waitsFor: [...job.after],
      chat: false,
    };
  }

  /** One job, whether its agent has started or it still waits in the queue. */
  find(id: string, agents: readonly PhoneNamed[]): PhoneJob | null {
    const entry = this.deps.board.conversations().find((candidate) => candidate.id === id);
    if (entry) return this.job(entry, agents);
    const queued = this.deps.queue.view().jobs.find((job) => job.agentId === id);
    return queued ? this.queued(queued, agents) : null;
  }

  snapshot(directory: Directory): PhoneSnapshot {
    const { board, queue } = this.deps;
    const reviewed = jobsBeingReviewed(board.entries());
    const jobs = board.conversations().map((entry) => this.job(entry, directory.agents, reviewed));
    jobs.sort((a, b) => b.since.localeCompare(a.since));
    const { paused, jobs: waiting } = queue.view();
    // A job is in the queue until its start is saved, a moment after its agent shows up.
    const started = new Set(board.entries().map((entry) => entry.id));
    const queued = waiting
      .filter((job) => !started.has(job.agentId))
      .map((job) => this.queued(job, directory.agents));
    const inState = (...states: PhoneJobState[]) =>
      jobs.filter((job) => states.includes(job.state)).slice(0, MAX_JOBS_PER_LIST);
    const active = inState("working");
    return {
      at: new Date().toISOString(),
      paused,
      working: active.length,
      needsYou: inState("needs_you"),
      review: inState("review"),
      active,
      upNext: [...inState("up_next"), ...queued, ...inState("stopped")],
      chats: inState("idle"),
      ...directory,
    };
  }

  private line(entry: BoardEntry): string | null {
    if (entry.settling) {
      return checksOf(entry) === "running" ? "Running the project's checks" : "Finishing";
    }
    if (entry.turn?.phase !== "open") return "Being reviewed";
    const last = this.deps.lastItem(entry.id);
    const activity = describeJobActivity(last ? [last] : [], { running: true });
    return ACTIVITY[activity?.text.replace("board.activity.", "") ?? ""] ?? ACTIVITY.working!;
  }

  private error(entry: BoardEntry, state: PhoneJobState): string | null {
    if (state === "stopped") {
      return STOPPED_BY_LIMIT[this.deps.stoppedBecause(entry.id) ?? ""] ?? null;
    }
    if (state !== "needs_you" || entry.agent.pendingPermissions.length > 0) return null;
    const failedCheck = entry.labels?.[CHECKS_FAILED_LABEL];
    const said = entry.agent.lastError?.trim() || this.deps.record(entry.id)?.lastError?.trim();
    if (entry.status !== "error" && entry.attentionReason !== "error" && failedCheck) {
      return `${failedCheck} still fails`;
    }
    return clip(said || "It stopped with an error", ERROR_LIMIT);
  }
}

function nameOf(provider: string, agents: readonly PhoneNamed[]): string {
  return agents.find((agent) => agent.id === provider)?.name ?? agentNameFor(provider, undefined);
}
