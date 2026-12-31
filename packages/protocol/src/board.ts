import { PARENT_AGENT_ID_LABEL } from "./agent-labels.js";
import { JOB_LABELS } from "./jobs.js";

/** What placing an agent on the board needs to know about it, on the daemon or in the app. */
export interface BoardAgent {
  id: string;
  status: string;
  turn: { phase: "idle" } | { phase: "open"; startedAt: Date | null };
  createdAt: Date;
  lastActivityAt: Date;
  archivedAt?: Date | null;
  attentionReason?: string | null;
  attentionTimestamp?: Date | null;
  pendingPermissionCount?: number;
  labels?: Record<string, string>;
  /** Its turn ended, but the user stopped it or Ganger still checks it: jobs that wait for it do. */
  unfinished?: boolean;
}

/** Marks the short-lived agent that writes a plan, so the board leaves it out. */
export const PLANNER_LABEL = "ganger-planner";

/** The label the daemon sets while it runs a project's checks on a finished job. */
export const CHECKS_LABEL = "ganger-checks";

export const CHECKS_FAILED_LABEL = "ganger-checks-failed";

export interface ChecksPlacement {
  column: "working" | "needs-you" | "review";
  status: { key: string; values?: Record<string, string | number> };
  tone: "running" | "danger" | "success";
}

/**
 * Where a finished job sits while its checks run: still working, back with you when they keep
 * failing, or in Review once they pass. Null when the project has no checks.
 */
export function checksPlacement(
  labels: Record<string, string> | undefined,
): ChecksPlacement | null {
  switch (labels?.[CHECKS_LABEL]) {
    case "running":
      return {
        column: "working",
        status: { key: "project.checks.status.running" },
        tone: "running",
      };
    case "fixing":
      return {
        column: "working",
        status: { key: "project.checks.status.fixing" },
        tone: "running",
      };
    case "failed":
      return {
        column: "needs-you",
        status: {
          key: "project.checks.status.failed",
          values: { check: labels?.[CHECKS_FAILED_LABEL] ?? "" },
        },
        tone: "danger",
      };
    case "passed":
      return { column: "review", status: { key: "project.checks.status.passed" }, tone: "success" };
    default:
      return null;
  }
}

export type BoardColumnId = "up-next" | "working" | "needs-you" | "review";

/** Copy the screens translate: an i18n key under `board` and the values it takes. */
export interface BoardText {
  key: string;
  values?: Record<string, string | number>;
}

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
  /** The provider that reviews the job; the daemon starts the reviewer when the job finishes. */
  reviewer: JOB_LABELS.reviewedBy,
} as const;

/** Marks the agent the daemon starts to review a job; it belongs to the job, not the board. */
export const REVIEWER_LABEL = "ganger-reviewer";

export interface BoardJobPart {
  index: number;
  total: number;
}

export function readPart(labels: Record<string, string> | undefined): BoardJobPart | null {
  const index = Number(labels?.[PLAN_LABELS.part]);
  const total = Number(labels?.[PLAN_LABELS.parts]);
  if (!Number.isInteger(index) || !Number.isInteger(total) || index < 1 || total < index) {
    return null;
  }
  return { index, total };
}

function isWaitingOnUser(agent: BoardAgent): boolean {
  return (agent.pendingPermissionCount ?? 0) > 0 || agent.attentionReason === "permission";
}

export function boardColumnForAgent(agent: BoardAgent): {
  column: BoardColumnId;
  status: BoardText;
  tone: BoardTone;
  since: Date | null;
} {
  if (agent.status === "initializing") {
    return {
      column: "up-next",
      status: { key: "board.status.starting" },
      tone: "running",
      since: agent.createdAt,
    };
  }
  if (isWaitingOnUser(agent)) {
    return {
      column: "needs-you",
      status: { key: "board.status.waitingForAnswer" },
      tone: "danger",
      since: agent.attentionTimestamp ?? agent.lastActivityAt,
    };
  }
  if (agent.status === "error" || agent.attentionReason === "error") {
    return {
      column: "needs-you",
      status: { key: "board.status.stoppedWithError" },
      tone: "danger",
      since: agent.attentionTimestamp ?? agent.lastActivityAt,
    };
  }
  if (agent.turn.phase === "open" || agent.status === "running") {
    const startedAt = agent.turn.phase === "open" ? agent.turn.startedAt : null;
    return {
      column: "working",
      status: { key: "board.status.working" },
      tone: "running",
      since: startedAt ?? agent.lastActivityAt,
    };
  }
  const since = agent.attentionTimestamp ?? agent.lastActivityAt;
  const checks = checksPlacement(agent.labels);
  if (checks) return { ...checks, since };
  return {
    column: "review",
    status: { key: "board.status.finished" },
    tone: "success",
    since,
  };
}

/**
 * Jobs whose reviewer is still at work. Such a job has passed its checks but is not ready for
 * you yet: the reviewer's findings may still send it back to its agent.
 */
export function jobsBeingReviewed(
  agents: Iterable<{
    archivedAt?: Date | null;
    labels?: Record<string, string>;
    status: string;
    turn?: { phase: string };
  }>,
): Set<string> {
  const ids = new Set<string>();
  for (const agent of agents) {
    if (agent.archivedAt || !agent.labels?.[REVIEWER_LABEL]) continue;
    const jobId = agent.labels[PARENT_AGENT_ID_LABEL];
    if (!jobId) continue;
    if (
      agent.status === "initializing" ||
      agent.status === "running" ||
      agent.turn?.phase === "open"
    ) {
      ids.add(jobId);
    }
  }
  return ids;
}

export type AttemptLetter = "A" | "B";

/** Which attempt an agent is, from its labels; a kept attempt is a plain job again. */
export function readAttempt(
  labels: Record<string, string> | undefined,
): { group: string; letter: AttemptLetter } | null {
  const group = labels?.[JOB_LABELS.attemptGroup];
  const letter = labels?.[JOB_LABELS.attempt];
  if (!group || (letter !== "A" && letter !== "B")) return null;
  return { group, letter };
}
