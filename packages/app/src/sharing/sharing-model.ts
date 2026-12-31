import { MOVED_TO_LABEL, OTHER_VERSION_LABEL } from "@ganger/protocol/agent-labels";
import type { JobCopy, JobMove, ShareState } from "@ganger/protocol/share";
import type { AggregatedAgent } from "@/hooks/use-aggregated-agents";
import { formatClock } from "@/board/job-usage";
import type { BoardJob } from "@/board/board-model";
import type { BoardText } from "@ganger/protocol/board";

export interface LinkedPc {
  /** Null until this PC has reached the other one once. */
  serverId: string | null;
  name: string;
  type: "laptop" | "desktop";
  here: boolean;
  online: boolean;
}

/** Which PC a job runs on, and what can be done about it from this one. */
export interface JobPlace {
  pc: LinkedPc;
  /** `bring` moves it here now. `carry-on` rebuilds it here from the last copy. */
  action: "bring" | "carry-on" | null;
  /** When the copy was made that this PC would carry on from. */
  copyAt: string | null;
  move: MoveStep | null;
}

export interface MoveStep {
  text: BoardText;
  percent: number;
}

/** This PC first, then the ones it is linked to. */
export function linkedPcs(sharing: ShareState): LinkedPc[] {
  return [
    { ...sharing.self, here: true, online: true },
    ...sharing.peers.map((peer) => ({ ...peer, here: false })),
  ];
}

export function isOnBoard(agent: Pick<AggregatedAgent, "labels">): boolean {
  return !agent.labels?.[MOVED_TO_LABEL] && !agent.labels?.[OTHER_VERSION_LABEL];
}

/**
 * One entry per job. Both PCs can have the same one: while it moves, and after this PC carried on
 * with a job the other one still had.
 */
export function oneOfEach(
  agents: readonly AggregatedAgent[],
  sharing: ShareState | null,
): AggregatedAgent[] {
  const listed = agents.filter(isOnBoard);
  if (!sharing || sharing.peers.length === 0) return listed;
  const elsewhere = new Set(
    sharing.jobs.filter((job) => job.state !== "here").map((job) => job.agentId),
  );
  const chosen = new Map<string, AggregatedAgent>();
  for (const agent of listed) {
    const other = chosen.get(agent.id);
    const here = agent.serverId === sharing.self.serverId;
    if (!other || here !== elsewhere.has(agent.id)) chosen.set(agent.id, agent);
  }
  return [...chosen.values()];
}

const PERCENT: Record<JobMove["phase"], number> = {
  finishing: 6,
  copying: 52,
  checking: 86,
  starting: 96,
};

export function moveStep(
  move: JobMove,
  options: { selfName: string; working: boolean; copyAt: string | null },
): MoveStep {
  const percent = PERCENT[move.phase];
  if (move.phase === "copying") {
    if (move.fromCopy) return { text: { key: "sharing.move.settingUp" }, percent };
    const name = move.direction === "to" ? move.peerName : options.selfName;
    return { text: { key: "sharing.move.copying", values: { name } }, percent };
  }
  if (move.phase !== "finishing") return { text: { key: "sharing.move.checking" }, percent };
  if (move.fromCopy && !options.copyAt) return { text: { key: "sharing.move.settingUp" }, percent };
  if (options.copyAt && move.fromCopy) {
    return {
      text: {
        key: "sharing.move.openingCopy",
        values: { time: formatClock(new Date(options.copyAt)) },
      },
      percent,
    };
  }
  const key = options.working ? "sharing.move.finishing" : "sharing.move.gettingReady";
  return { text: { key }, percent };
}

function jobFromCopy(copy: JobCopy, serverId: string): BoardJob {
  return {
    key: copy.agentId,
    kind: "agent",
    serverId,
    agentId: copy.agentId,
    workspaceId: null,
    title: copy.title?.trim() ?? "",
    projectKey: null,
    projectName: copy.projectName,
    part: null,
    planTitle: null,
    column: copy.working ? "working" : "review",
    status: { key: copy.working ? "board.status.working" : "board.status.finished" },
    tone: copy.working ? "running" : "success",
    since: null,
    question: null,
    activityAt: 0,
    createdAt: Date.parse(copy.at),
    attemptGroup: null,
    providers: [copy.provider],
  };
}

function isCopyOf(copy: JobCopy, pc: LinkedPc): boolean {
  return copy.fromServerId ? copy.fromServerId === pc.serverId : copy.fromName === pc.name;
}

function actionFor(job: BoardJob, pc: LinkedPc, copy: JobCopy | undefined): JobPlace["action"] {
  if (pc.here || job.kind === "planned" || job.attemptGroup) return null;
  if (pc.online) return "bring";
  return copy ? "carry-on" : null;
}

function placeJob(job: BoardJob, pcs: readonly LinkedPc[], sharing: ShareState): BoardJob {
  const pc = pcs.find((entry) => entry.serverId === job.serverId);
  if (!pc) return job;
  const copy = pc.here
    ? undefined
    : sharing.copies.find((entry) => entry.agentId === job.agentId && isCopyOf(entry, pc));
  const copyAt = copy?.at ?? null;
  const move = sharing.moves.find((entry) => entry.agentId === job.agentId);
  const working = job.tone === "running";
  const step = move ? moveStep(move, { selfName: sharing.self.name, working, copyAt }) : null;
  const placed: BoardJob = {
    ...job,
    // The same card on either PC, so it glides when the job moves.
    key: job.agentId && !job.attemptGroup ? job.agentId : job.key,
    place: { pc, action: actionFor(job, pc, copy), copyAt, move: step },
  };
  if (!pc.online && job.column !== "review" && job.kind === "agent") {
    placed.status = { key: "sharing.card.stoppedWith", values: { name: pc.name } };
    placed.tone = "idle";
  }
  return placed;
}

/**
 * Says on each job which PC has it, and adds the jobs of a PC that is off from their copies.
 * Jobs on a host that is not one of the linked PCs are left as they are.
 */
export function placeJobs(jobs: readonly BoardJob[], sharing: ShareState | null): BoardJob[] {
  if (!sharing || sharing.peers.length === 0) return [...jobs];
  const pcs = linkedPcs(sharing);
  const known = new Set(jobs.map((job) => job.agentId));
  const fromCopies = pcs
    .filter((pc) => !pc.here && !pc.online && pc.serverId)
    .flatMap((pc) =>
      sharing.copies
        .filter((copy) => isCopyOf(copy, pc) && !known.has(copy.agentId))
        .map((copy) => jobFromCopy(copy, pc.serverId ?? "")),
    );
  return [...jobs, ...fromCopies].map((job) => placeJob(job, pcs, sharing));
}

/** This PC's jobs come first in each column, otherwise in the order they had. */
export function hereFirst(jobs: readonly BoardJob[]): BoardJob[] {
  const elsewhere = (job: BoardJob) => job.place !== undefined && !job.place.pc.here;
  return [...jobs.filter((job) => !elsewhere(job)), ...jobs.filter(elsewhere)];
}

/** Jobs with a second version on another PC, that this PC can compare and choose between. */
export function jobsWithTwoVersions(sharing: ShareState): { agentId: string; peerName: string }[] {
  return sharing.jobs
    .filter((job) => job.rival && job.peerName !== null)
    .filter((job) => sharing.peers.some((peer) => peer.online && peer.name === job.peerName))
    .map((job) => ({ agentId: job.agentId, peerName: job.peerName ?? "" }));
}
