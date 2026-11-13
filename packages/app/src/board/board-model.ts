import type { AggregatedAgent } from "@/hooks/use-aggregated-agents";
import { PLANNER_LABEL } from "@/board/planner";

export type BoardColumnId = "up-next" | "working" | "needs-you" | "review";

export const BOARD_COLUMNS: readonly { id: BoardColumnId; title: string }[] = [
  { id: "up-next", title: "Up next" },
  { id: "working", title: "Working" },
  { id: "needs-you", title: "Needs you" },
  { id: "review", title: "Review" },
];

export type BoardTone = "idle" | "running" | "danger" | "warning" | "success";

/**
 * Agent labels the planner writes so a job knows which plan it belongs to. Labels travel with the
 * agent on the daemon, so every device sees the same plan.
 */
export const PLAN_LABELS = {
  plan: "ganger-plan",
  planTitle: "ganger-plan-title",
  part: "ganger-part",
  parts: "ganger-parts",
  after: "ganger-after",
} as const;

export interface BoardJobPart {
  index: number;
  total: number;
}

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
  statusText: string;
  tone: BoardTone;
  /** When the current state began, for the elapsed time on the card. */
  since: Date | null;
  /** The question a job is waiting on, shown on its card. */
  question: string | null;
  /** Changes whenever the agent does something, so the card knows to look again. */
  activityAt: number;
}

/** A planned job that waits for earlier parts before its agent starts. */
export interface PlannedJob {
  id: string;
  planId: string;
  planTitle: string;
  serverId: string;
  projectKey: string;
  projectName: string;
  title: string;
  part: number;
  parts: number;
  after: number[];
  createdAt: string;
}

export function readPart(labels: Record<string, string> | undefined): BoardJobPart | null {
  const index = Number(labels?.[PLAN_LABELS.part]);
  const total = Number(labels?.[PLAN_LABELS.parts]);
  if (!Number.isInteger(index) || !Number.isInteger(total) || index < 1 || total < index) {
    return null;
  }
  return { index, total };
}

export function describeAfter(after: readonly number[]): string {
  if (after.length === 0) return "";
  const sorted = [...after].sort((a, b) => a - b);
  const contiguous = sorted.every((value, i) => i === 0 || value === sorted[i - 1] + 1);
  if (sorted.length === 1) return `part ${sorted[0]}`;
  if (contiguous) return `parts ${sorted[0]} to ${sorted[sorted.length - 1]}`;
  return `parts ${sorted.slice(0, -1).join(", ")} and ${sorted[sorted.length - 1]}`;
}

function isWaitingOnUser(agent: AggregatedAgent): boolean {
  return (agent.pendingPermissionCount ?? 0) > 0 || agent.attentionReason === "permission";
}

export function boardColumnForAgent(agent: AggregatedAgent): {
  column: BoardColumnId;
  statusText: string;
  tone: BoardTone;
  since: Date | null;
} {
  if (agent.status === "initializing") {
    return { column: "up-next", statusText: "Starting", tone: "running", since: agent.createdAt };
  }
  if (isWaitingOnUser(agent)) {
    return {
      column: "needs-you",
      statusText: "Waiting for your answer",
      tone: "danger",
      since: agent.attentionTimestamp ?? agent.lastActivityAt,
    };
  }
  if (agent.status === "error" || agent.attentionReason === "error") {
    return {
      column: "needs-you",
      statusText: "Stopped with an error",
      tone: "danger",
      since: agent.attentionTimestamp ?? agent.lastActivityAt,
    };
  }
  if (agent.turn.phase === "open" || agent.status === "running") {
    const startedAt = agent.turn.phase === "open" ? agent.turn.startedAt : null;
    return {
      column: "working",
      statusText: "Working",
      tone: "running",
      since: startedAt ?? agent.lastActivityAt,
    };
  }
  return {
    column: "review",
    statusText: "Finished",
    tone: "success",
    since: agent.attentionTimestamp ?? agent.lastActivityAt,
  };
}

export function formatElapsed(since: Date | null, now: Date): string | null {
  if (!since) return null;
  const minutes = Math.max(0, Math.floor((now.getTime() - since.getTime()) / 60_000));
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h`;
  return `${Math.floor(hours / 24)} d`;
}

function jobFromAgent(agent: AggregatedAgent): BoardJob {
  const state = boardColumnForAgent(agent);
  return {
    key: `${agent.serverId}:${agent.id}`,
    kind: "agent",
    serverId: agent.serverId,
    agentId: agent.id,
    workspaceId: agent.workspaceId ?? null,
    title: agent.title?.trim() || "New job",
    projectKey: agent.projectPlacement?.projectKey ?? null,
    projectName: agent.projectPlacement?.projectName ?? null,
    part: readPart(agent.labels),
    planTitle: agent.labels?.[PLAN_LABELS.planTitle] ?? null,
    column: state.column,
    statusText: state.statusText,
    tone: state.tone,
    since: state.since,
    question: null,
    activityAt: agent.lastActivityAt.getTime(),
  };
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
    statusText: planned.after.length > 0 ? `Waits for ${describeAfter(planned.after)}` : "Starting",
    tone: "idle",
    since: null,
    question: null,
    activityAt: 0,
  };
}

export interface BoardModel {
  columns: Record<BoardColumnId, BoardJob[]>;
  jobCount: number;
  runningCount: number;
  projectCount: number;
  finishedTodayCount: number;
  jobCountByProject: Map<string, number>;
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

function byPart(a: BoardJob, b: BoardJob): number {
  const plan = (a.planTitle ?? "").localeCompare(b.planTitle ?? "");
  if (plan !== 0) return plan;
  return (a.part?.index ?? 0) - (b.part?.index ?? 0);
}

export function buildBoardModel(input: {
  agents: readonly AggregatedAgent[];
  plannedJobs: readonly PlannedJob[];
  /** Projects are matched by name, the one thing a job and a project list entry share. */
  projectName?: string | null;
  query?: string;
  now: Date;
}): BoardModel {
  const columns: Record<BoardColumnId, BoardJob[]> = {
    "up-next": [],
    working: [],
    "needs-you": [],
    review: [],
  };
  const jobCountByProject = new Map<string, number>();
  const projects = new Set<string>();
  let runningCount = 0;
  let finishedTodayCount = 0;
  let jobCount = 0;
  const query = input.query?.trim().toLowerCase() ?? "";

  const jobs = [
    ...input.agents
      .filter((agent) => !agent.archivedAt && !agent.labels?.[PLANNER_LABEL])
      .map(jobFromAgent),
    ...input.plannedJobs.map(jobFromPlanned),
  ];
  for (const job of jobs) {
    if (job.projectName) {
      jobCountByProject.set(job.projectName, (jobCountByProject.get(job.projectName) ?? 0) + 1);
    }
    if (input.projectName && job.projectName !== input.projectName) continue;
    if (query && !`${job.title} ${job.projectName ?? ""}`.toLowerCase().includes(query)) continue;
    jobCount += 1;
    if (job.projectName) projects.add(job.projectName);
    if (job.column === "working") runningCount += 1;
    if (job.column === "review" && job.since && isSameDay(job.since, input.now)) {
      finishedTodayCount += 1;
    }
    columns[job.column].push(job);
  }
  for (const column of BOARD_COLUMNS) {
    columns[column.id].sort(COLUMN_ORDER[column.id]);
  }
  return {
    columns,
    jobCount,
    runningCount,
    projectCount: projects.size,
    finishedTodayCount,
    jobCountByProject,
  };
}

export function describeBoardSummary(model: Pick<BoardModel, "projectCount" | "runningCount">) {
  const projects = `${model.projectCount} ${model.projectCount === 1 ? "project" : "projects"}`;
  const agents = `${model.runningCount} ${model.runningCount === 1 ? "agent" : "agents"} running`;
  return `${projects}, ${agents}`;
}
