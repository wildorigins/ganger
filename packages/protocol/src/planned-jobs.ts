import { z } from "zod";
import { isChatAgent, MOVED_TO_LABEL } from "./agent-labels.js";
import {
  boardColumnForAgent,
  PLAN_LABELS,
  PLANNER_LABEL,
  REVIEWER_LABEL,
  type BoardAgent,
} from "./board.js";
import type { UsageReportEntry } from "./messages.js";
import { DEFAULT_JOB_DEFAULTS_SETTINGS } from "./settings-pages.js";

type AvailableUsageReport = Extract<UsageReportEntry["report"], { status: "available" }>;
type UsageWindow = AvailableUsageReport["windows"][number];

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

/** A job the planner made that waits for earlier parts, with what it needs to start later. */
export interface WaitingJob extends PlannedJob {
  projectId: string;
  repoRoot: string;
  provider: string;
  prompt: string;
  ownWorkspace: boolean;
  /** Starts as soon as its parts are done, even when every slot is busy. */
  ignoreSlots: boolean;
  /** The agent that reviews the job before it reaches Review. */
  reviewer?: string;
}

export const WaitingJobSchema = z.object({
  id: z.string(),
  planId: z.string(),
  planTitle: z.string(),
  serverId: z.string(),
  projectKey: z.string(),
  projectName: z.string(),
  title: z.string(),
  part: z.number().int(),
  parts: z.number().int(),
  after: z.array(z.number().int()),
  createdAt: z.string(),
  projectId: z.string(),
  repoRoot: z.string(),
  provider: z.string(),
  prompt: z.string(),
  ownWorkspace: z.boolean(),
  ignoreSlots: z.boolean(),
  reviewer: z.string().optional(),
});

export interface PlanDraftJob {
  key: string;
  title: string;
  description: string;
  after: number[];
  provider: string;
}

export interface PlanDraft {
  title: string;
  jobs: PlanDraftJob[];
}

const PlanSchema = z.object({
  title: z.string().min(1),
  jobs: z
    .array(
      z.object({
        title: z.string().min(1),
        description: z.string().default(""),
        after: z.array(z.number().int().positive()).default([]),
      }),
    )
    .min(1),
});

let nextJobKey = 1;

export function newJobKey(): string {
  nextJobKey += 1;
  return `job-${Date.now().toString(36)}-${nextJobKey}`;
}

export function buildPlanningPrompt(goal: string): string {
  return [
    "Split this goal into a short list of coding jobs for separate agents to do in this project.",
    "Look at the project first so the jobs fit how it is built. Do not change any files.",
    "Each job should be something one agent can finish and test on its own branch.",
    "Use as few jobs as the goal needs, at most 8. A job may wait for earlier jobs by number.",
    "Reply with only this JSON and nothing else:",
    '{"title": "short name for the whole plan", "jobs": [{"title": "short job name", "description": "one or two plain sentences", "after": [1]}]}',
    "",
    `Goal: ${goal}`,
  ].join("\n");
}

/** Reads the plan out of the planner's reply, which may wrap the JSON in prose or a fence. */
export function parsePlan(text: string | null, provider: string): PlanDraft | null {
  if (!text) return null;
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  const parsed = PlanSchema.safeParse(raw);
  if (!parsed.success) return null;
  const count = parsed.data.jobs.length;
  return {
    title: parsed.data.title.trim(),
    jobs: parsed.data.jobs.map((job, index) => ({
      key: newJobKey(),
      title: job.title.trim(),
      description: job.description.trim(),
      after: [...new Set(job.after.filter((part) => part <= count && part < index + 1))],
      provider,
    })),
  };
}

/** A plan of one job, the goal itself, for when there is no planner reply to use. */
export function singleJobPlan(goal: string, provider: string): PlanDraft {
  const firstLine = goal.split("\n")[0]?.trim() ?? "";
  const title = firstLine.length > 60 ? `${firstLine.slice(0, 57)}...` : firstLine;
  return {
    title: title || "New job",
    jobs: [{ key: newJobKey(), title: title || "New job", description: goal, after: [], provider }],
  };
}

export interface PlannerProject {
  key: string;
  name: string;
  serverId: string;
  projectId: string;
  repoRoot: string;
}

export function buildWaitingJobs(input: {
  plan: PlanDraft;
  jobs: PlanDraftJob[];
  project: PlannerProject;
  goal: string;
  reviewer: { provider: string; label: string } | null;
  ownWorkspace: boolean;
  ignoreSlots: boolean;
}): WaitingJob[] {
  const planId = newJobKey();
  const createdAt = new Date().toISOString();
  const count = input.jobs.length;
  return input.jobs.map((job, index) => ({
    id: `${planId}-${index + 1}`,
    planId,
    planTitle: input.plan.title,
    serverId: input.project.serverId,
    projectKey: input.project.key,
    projectName: input.project.name,
    title: job.title.trim(),
    part: index + 1,
    parts: count,
    after: job.after,
    createdAt,
    projectId: input.project.projectId,
    repoRoot: input.project.repoRoot,
    provider: job.provider,
    prompt: `${job.title.trim()}\n\n${job.description.trim() || input.goal}\n\nThis is part ${index + 1} of ${count} of "${input.plan.title}". The goal: ${input.goal}`,
    ownWorkspace: input.ownWorkspace,
    ignoreSlots: input.ignoreSlots,
    ...(input.reviewer ? { reviewer: input.reviewer.provider } : {}),
  }));
}

export interface JobStartRequest {
  id: string;
  planId: string;
  planTitle: string;
  title: string;
  prompt: string;
  provider: string;
  part: number;
  parts: number;
  after: number[];
  projectId: string;
  repoRoot: string;
  ownWorkspace: boolean;
  reviewer?: string;
}

function slugify(text: string): string {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return slug || "job";
}

/** What to ask the daemon for to start a job: its workspace, and its agent in it. */
export function jobWorkspaceRequest(job: JobStartRequest) {
  return {
    title: job.title,
    source: job.ownWorkspace
      ? {
          kind: "worktree" as const,
          cwd: job.repoRoot,
          projectId: job.projectId,
          worktreeSlug: `${slugify(job.title)}-${job.id.slice(0, 6)}`,
        }
      : { kind: "directory" as const, path: job.repoRoot, projectId: job.projectId },
    agent: {
      provider: job.provider,
      cwd: job.repoRoot,
      title: job.title,
      initialPrompt: job.prompt,
      labels: buildJobLabels(job),
    },
  };
}

export function buildJobLabels(job: JobStartRequest): Record<string, string> {
  return {
    [PLAN_LABELS.plan]: job.planId,
    [PLAN_LABELS.planTitle]: job.planTitle,
    [PLAN_LABELS.part]: String(job.part),
    [PLAN_LABELS.parts]: String(job.parts),
    ...(job.after.length > 0 ? { [PLAN_LABELS.after]: job.after.join(",") } : {}),
    ...(job.reviewer ? { [PLAN_LABELS.reviewer]: job.reviewer } : {}),
  };
}

/**
 * Parts of a plan whose jobs have finished, keyed by plan id. A part handed to another agent has
 * two agents, and the one still here decides. One that moved to another PC is not finished here.
 */
export function finishedPartsByPlan(agents: readonly BoardAgent[]): Map<string, Set<number>> {
  const finished = new Map<string, Set<number>>();
  const open = new Set<string>();
  const live = agents.filter((agent) => !agent.archivedAt);
  const archived = agents.filter((agent) => agent.archivedAt);
  for (const agent of [...live, ...archived]) {
    const planId = agent.labels?.[PLAN_LABELS.plan];
    const part = Number(agent.labels?.[PLAN_LABELS.part]);
    if (!planId || !Number.isInteger(part)) continue;
    const key = `${planId}/${part}`;
    const done = agent.archivedAt
      ? !agent.labels?.[MOVED_TO_LABEL]
      : !agent.unfinished && boardColumnForAgent(agent).column === "review";
    if (!done) open.add(key);
    if (!done || open.has(key)) continue;
    const parts = finished.get(planId) ?? new Set<number>();
    parts.add(part);
    finished.set(planId, parts);
  }
  return finished;
}

/** How jobs wait: the slots, and the plan level at which new jobs pause or move agent. */
export interface RunnerPolicy {
  maxRunning: number;
  /** 100 means jobs never pause. */
  pauseAtPercent: number;
  /** The agent jobs move to while their own is paused; null keeps them waiting. */
  fallbackProvider: string | null;
  /** How full the fullest window of a provider's plan is, when its usage is known. */
  planPercent: (provider: string) => number | null;
}

export const DEFAULT_RUNNER_POLICY: RunnerPolicy = {
  maxRunning: DEFAULT_JOB_DEFAULTS_SETTINGS.maxRunningAgents,
  pauseAtPercent: DEFAULT_JOB_DEFAULTS_SETTINGS.pausePlanAtPercent,
  fallbackProvider: DEFAULT_JOB_DEFAULTS_SETTINGS.fallbackProvider,
  planPercent: () => null,
};

function isPaused(policy: RunnerPolicy, provider: string): boolean {
  if (policy.pauseAtPercent >= 100) return false;
  const percent = policy.planPercent(provider);
  return percent !== null && percent >= policy.pauseAtPercent;
}

/** The agent a ready job starts with, or null while it has to wait for its plan. */
export function providerForJob(policy: RunnerPolicy, provider: string): string | null {
  if (!isPaused(policy, provider)) return provider;
  const fallback = policy.fallbackProvider;
  if (fallback && fallback !== provider && !isPaused(policy, fallback)) return fallback;
  return null;
}

/** Jobs counted against the slots: agents working on jobs, not planners or reviewers. */
export function countRunningJobs(agents: readonly BoardAgent[]): number {
  return agents.filter(
    (agent) =>
      !agent.archivedAt &&
      !agent.labels?.[PLANNER_LABEL] &&
      !agent.labels?.[REVIEWER_LABEL] &&
      !isChatAgent(agent.labels) &&
      boardColumnForAgent(agent).column === "working",
  ).length;
}

export function readyWaitingJobs(
  jobs: readonly WaitingJob[],
  agents: readonly BoardAgent[],
  policy: RunnerPolicy = DEFAULT_RUNNER_POLICY,
): WaitingJob[] {
  const finished = finishedPartsByPlan(agents);
  let running = countRunningJobs(agents);
  const ready: WaitingJob[] = [];
  for (const job of jobs) {
    if (!job.after.every((part) => finished.get(job.planId)?.has(part))) continue;
    if (!job.ignoreSlots && running >= policy.maxRunning) continue;
    const provider = providerForJob(policy, job.provider);
    if (!provider) continue;
    running += 1;
    ready.push(provider === job.provider ? job : { ...job, provider });
  }
  return ready;
}

/** The fullest window of each provider's plan, from the usage reports the user turned on. */
export function planPercentFrom(reports: readonly UsageReportEntry[]) {
  return (provider: string): number | null => {
    let top: number | null = null;
    for (const entry of reports) {
      if (entry.sourceId !== provider || entry.report.status !== "available") continue;
      for (const window of entry.report.windows) {
        const used = usedPercent(window);
        if (used !== null && (top === null || used > top)) top = used;
      }
    }
    return top;
  };
}

export function usedPercent(window: UsageWindow): number | null {
  if (window.usedPct != null) return window.usedPct;
  if (window.remainingPct != null) return 100 - window.remainingPct;
  return null;
}
