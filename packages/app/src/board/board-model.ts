import { networkRequestHost } from "@ganger/protocol/network-request";
import type { TFunction } from "i18next";
import equal from "fast-deep-equal";
import type { ShareState } from "@ganger/protocol/share";
import { hereFirst, oneOfEach, placeJobs, type JobPlace } from "@/sharing/sharing-model";
import type { AggregatedAgent } from "@/hooks/use-aggregated-agents";
import { isChatAgent } from "@ganger/protocol/agent-labels";
import {
  boardColumnForAgent,
  type BoardColumnId,
  type BoardJobPart,
  type BoardText,
  type BoardTone,
  jobsBeingReviewed,
  PLAN_LABELS,
  PLANNER_LABEL,
  readAttempt,
  readPart,
  REVIEWER_LABEL,
} from "@ganger/protocol/board";
import type { PlannedJob } from "@ganger/protocol/planned-jobs";

export const BOARD_COLUMNS: readonly { id: BoardColumnId; titleKey: string }[] = [
  { id: "up-next", titleKey: "board.columns.upNext" },
  { id: "working", titleKey: "board.columns.working" },
  { id: "needs-you", titleKey: "board.columns.needsYou" },
  { id: "review", titleKey: "board.columns.review" },
];

export interface BoardJob {
  key: string;
  kind: "agent" | "planned";
  serverId: string;
  agentId: string | null;
  workspaceId: string | null;
  title: string;
  projectKey: string | null;
  projectName: string | null;
  part: BoardJobPart | null;
  planTitle: string | null;
  column: BoardColumnId;
  status: BoardText;
  tone: BoardTone;
  /** When the current state began, for the elapsed time on the card. */
  since: Date | null;
  /** The question a job is waiting on, shown on its card. */
  question: string | null;
  /** Changes whenever the agent does something, so the card knows to look again. */
  activityAt: number;
  /** When it was made, which keeps running cards in place while their agents work. */
  createdAt: number;
  /** Set on the card that stands for two attempts at one job; it opens their comparison. */
  attemptGroup: string | null;
  /** Who works on it: one agent, or two when the card stands for two attempts. */
  providers: string[];
  /** Which linked PC has the job; missing when there is only this one. */
  place?: JobPlace;
}

/** How a list of parts reads: one part, a run like 1 to 3, or a list like 1, 2 and 4. */
export function describeAfter(after: readonly number[]): {
  form: "One" | "Range" | "List";
  values: Record<string, number | string>;
} | null {
  if (after.length === 0) return null;
  const sorted = [...after].sort((a, b) => a - b);
  const last = sorted[sorted.length - 1];
  if (sorted.length === 1) return { form: "One", values: { part: last } };
  const contiguous = sorted.every((value, i) => i === 0 || value === sorted[i - 1] + 1);
  if (contiguous) return { form: "Range", values: { first: sorted[0], last } };
  return { form: "List", values: { list: sorted.slice(0, -1).join(", "), last } };
}

/** The words a waiting job puts to the user: the agent's own question when it asked one. */
export function describeQuestion(
  request: {
    name?: string;
    kind?: string;
    title?: string;
    description?: string;
    input?: Record<string, unknown>;
  },
  t: TFunction,
): string | null {
  const host = networkRequestHost({ name: request.name ?? "", input: request.input });
  if (host) return t("network.request.question", { host });
  if (request.kind === "question") {
    const questions = request.input?.questions;
    const first = Array.isArray(questions) ? (questions[0] as { question?: unknown }) : null;
    if (first && typeof first.question === "string" && first.question.trim()) {
      return first.question.trim();
    }
  }
  return request.description?.trim() || request.title?.trim() || null;
}

export function formatElapsed(since: Date | null, now: Date): BoardText | null {
  if (!since) return null;
  const minutes = Math.max(0, Math.floor((now.getTime() - since.getTime()) / 60_000));
  if (minutes < 1) return { key: "board.elapsed.now" };
  if (minutes < 60) return { key: "board.elapsed.minutes", values: { count: minutes } };
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return { key: "board.elapsed.hours", values: { count: hours } };
  return { key: "board.elapsed.days", values: { count: Math.floor(hours / 24) } };
}

function jobFromAgent(agent: AggregatedAgent): BoardJob {
  const state = boardColumnForAgent(agent);
  return {
    key: `${agent.serverId}:${agent.id}`,
    kind: "agent",
    serverId: agent.serverId,
    agentId: agent.id,
    workspaceId: agent.workspaceId ?? null,
    title: agent.title?.trim() ?? "",
    projectKey: agent.projectPlacement?.projectKey ?? null,
    projectName: agent.projectPlacement?.projectName ?? null,
    part: readPart(agent.labels),
    planTitle: agent.labels?.[PLAN_LABELS.planTitle] ?? null,
    column: state.column,
    status: state.status,
    tone: state.tone,
    since: state.since,
    question: null,
    activityAt: agent.lastActivityAt.getTime(),
    createdAt: agent.createdAt.getTime(),
    attemptGroup: null,
    providers: [agent.provider],
  };
}

/**
 * Two attempts at one job show as one card, the first attempt's, until one of them is kept.
 */
function foldAttempts(agents: readonly AggregatedAgent[]): BoardJob[] {
  const letters = new Map<string, Set<string>>();
  for (const agent of agents) {
    const attempt = readAttempt(agent.labels);
    if (!attempt) continue;
    const seen = letters.get(attempt.group) ?? new Set<string>();
    seen.add(attempt.letter);
    letters.set(attempt.group, seen);
  }
  const jobs: BoardJob[] = [];
  for (const agent of agents) {
    const attempt = readAttempt(agent.labels);
    const paired = attempt ? letters.get(attempt.group)?.size === 2 : false;
    if (attempt && paired && attempt.letter === "B") continue;
    const job = jobFromAgent(agent);
    if (attempt && paired) {
      const both = agents.filter((other) => readAttempt(other.labels)?.group === attempt.group);
      const working = both.some((other) => boardColumnForAgent(other).column === "working");
      jobs.push({
        ...job,
        attemptGroup: attempt.group,
        column: working ? "working" : "review",
        status: { key: "job.compare.cardStatus" },
        tone: working ? "running" : "warning",
        providers: [...new Set(both.map((other) => other.provider))],
      });
    } else {
      jobs.push(job);
    }
  }
  return jobs;
}

function waitingStatus(after: readonly number[]): BoardText {
  const parts = describeAfter(after);
  if (!parts) return { key: "board.status.starting" };
  return { key: `board.status.waitsFor${parts.form}`, values: parts.values };
}

function jobFromPlanned(planned: PlannedJob): BoardJob {
  return {
    key: `planned:${planned.id}`,
    kind: "planned",
    serverId: planned.serverId,
    agentId: null,
    workspaceId: null,
    title: planned.title,
    projectKey: planned.projectKey,
    projectName: planned.projectName,
    part: { index: planned.part, total: planned.parts },
    planTitle: planned.planTitle,
    column: "up-next",
    status: waitingStatus(planned.after),
    tone: "idle",
    since: null,
    question: null,
    activityAt: 0,
    createdAt: Date.parse(planned.createdAt),
    attemptGroup: null,
    providers: [],
  };
}

export interface BoardModel {
  columns: Record<BoardColumnId, BoardJob[]>;
  jobCount: number;
  runningCount: number;
  projectCount: number;
  finishedTodayCount: number;
  jobCountByProject: Map<string, number>;
  /** Jobs being worked on by each host, whatever the board is narrowed to. */
  workingByHost: Map<string, number>;
}

function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

const COLUMN_ORDER: Record<BoardColumnId, (a: BoardJob, b: BoardJob) => number> = {
  "up-next": byPart,
  working: byPart,
  "needs-you": (a, b) => (a.since?.getTime() ?? 0) - (b.since?.getTime() ?? 0),
  review: (a, b) => (b.since?.getTime() ?? 0) - (a.since?.getTime() ?? 0),
};

/** Keeps the jobs that are as they were, so one agent's news redraws only its own card. */
export function keepSameJobs(before: BoardModel | null, after: BoardModel): BoardModel {
  if (!before) return after;
  const known = new Map(
    Object.values(before.columns)
      .flat()
      .map((job) => [job.key, job]),
  );
  const keep = (job: BoardJob) => {
    const earlier = known.get(job.key);
    return earlier && equal(earlier, job) ? earlier : job;
  };
  return {
    ...after,
    columns: {
      "up-next": after.columns["up-next"].map(keep),
      working: after.columns.working.map(keep),
      "needs-you": after.columns["needs-you"].map(keep),
      review: after.columns.review.map(keep),
    },
  };
}

/** Parts of a plan stay together in order, and jobs outside any plan follow them, newest first. */
function byPart(a: BoardJob, b: BoardJob): number {
  if (Boolean(a.planTitle) !== Boolean(b.planTitle)) return a.planTitle ? -1 : 1;
  const plan = (a.planTitle ?? "").localeCompare(b.planTitle ?? "");
  if (plan !== 0) return plan;
  return (a.part?.index ?? 0) - (b.part?.index ?? 0) || b.createdAt - a.createdAt;
}

function isWanted(
  job: BoardJob,
  wanted: { pcId?: string | null; projectName?: string | null; query: string },
): boolean {
  if (wanted.pcId && job.serverId !== wanted.pcId) return false;
  if (wanted.projectName && job.projectName !== wanted.projectName) return false;
  return `${job.title} ${job.projectName ?? ""}`.toLowerCase().includes(wanted.query);
}

const NOTHING_MOVING: ReadonlyMap<string, BoardJob> = new Map();

function isJobAgent(agent: AggregatedAgent): boolean {
  return (
    !agent.archivedAt &&
    !agent.labels?.[PLANNER_LABEL] &&
    !agent.labels?.[REVIEWER_LABEL] &&
    !isChatAgent(agent.labels)
  );
}

export function buildBoardModel(input: {
  agents: readonly AggregatedAgent[];
  plannedJobs: readonly PlannedJob[];
  /** Projects are matched by name, the one thing a job and a project list entry share. */
  projectName?: string | null;
  query?: string;
  sharing?: ShareState | null;
  /** Jobs on their way to another PC, which stay as they were until they are there. */
  movingJobs?: ReadonlyMap<string, BoardJob>;
  /** Shows only the jobs on this PC. */
  pcId?: string | null;
  now: Date;
}): BoardModel {
  const columns: Record<BoardColumnId, BoardJob[]> = {
    "up-next": [],
    working: [],
    "needs-you": [],
    review: [],
  };
  const jobCountByProject = new Map<string, number>();
  const workingByHost = new Map<string, number>();
  const projects = new Set<string>();
  let runningCount = 0;
  let finishedTodayCount = 0;
  let jobCount = 0;
  const query = input.query?.trim().toLowerCase() ?? "";

  const sharing = input.sharing ?? null;
  const moving = input.movingJobs ?? NOTHING_MOVING;
  const liveAgents = oneOfEach(input.agents, sharing).filter(
    (agent) => isJobAgent(agent) && !moving.has(agent.id),
  );
  const reviewing = jobsBeingReviewed(input.agents);
  const jobs = placeJobs(
    [...foldAttempts(liveAgents), ...moving.values(), ...input.plannedJobs.map(jobFromPlanned)],
    sharing,
  );
  for (const job of jobs) {
    if (job.column === "review" && job.agentId && reviewing.has(job.agentId)) {
      job.column = "working";
      job.status = { key: "board.status.reviewing" };
      job.tone = "running";
    }
    if (job.projectName) {
      jobCountByProject.set(job.projectName, (jobCountByProject.get(job.projectName) ?? 0) + 1);
    }
    if (job.column === "working") {
      workingByHost.set(job.serverId, (workingByHost.get(job.serverId) ?? 0) + 1);
    }
    if (!isWanted(job, { ...input, query })) continue;
    jobCount += 1;
    if (job.projectName) projects.add(job.projectName);
    if (job.column === "working") runningCount += 1;
    if (job.column === "review" && job.since && isSameDay(job.since, input.now)) {
      finishedTodayCount += 1;
    }
    columns[job.column].push(job);
  }
  for (const column of BOARD_COLUMNS) {
    columns[column.id] = hereFirst(columns[column.id].sort(COLUMN_ORDER[column.id]));
  }
  return {
    columns,
    jobCount,
    runningCount,
    projectCount: projects.size,
    finishedTodayCount,
    jobCountByProject,
    workingByHost,
  };
}
