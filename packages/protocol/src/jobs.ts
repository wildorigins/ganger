import { z } from "zod";

/**
 * What a job's agent may do on its own. Each kind of action has a level the user sets per job;
 * the daemon answers the agent's permission requests from it, so "Ask first" is the only level
 * that reaches the user.
 */
export const JOB_ACTIONS = ["edit", "run", "install", "commit", "push"] as const;
export type JobAction = (typeof JOB_ACTIONS)[number];

export const JOB_ACTION_LEVELS = ["allowed", "ask", "never"] as const;
export type JobActionLevel = (typeof JOB_ACTION_LEVELS)[number];

export type JobPermissions = Record<JobAction, JobActionLevel>;

export const DEFAULT_JOB_PERMISSIONS: JobPermissions = {
  edit: "allowed",
  run: "ask",
  install: "ask",
  commit: "allowed",
  push: "never",
};

/** A job stops by itself once it has run this long or used this many tokens. */
export interface JobLimits {
  minutes: number;
  tokens: number;
}

export const DEFAULT_JOB_LIMITS: JobLimits = { minutes: 45, tokens: 500_000 };

/** What a new job may do and when it stops, before the job's own labels change anything. */
export interface JobDefaults {
  permissions: JobPermissions;
  limits: JobLimits;
}

export const DEFAULT_JOB_DEFAULTS: JobDefaults = {
  permissions: DEFAULT_JOB_PERMISSIONS,
  limits: DEFAULT_JOB_LIMITS,
};

/**
 * Agent labels that carry a job's own settings. Labels travel with the agent, so every device
 * sees and changes the same settings.
 */
export const JOB_LABELS = {
  permission: (action: JobAction) => `ganger-can-${action}`,
  stopMinutes: "ganger-stop-minutes",
  stopTokens: "ganger-stop-tokens",
  /** Two attempts at one job share a group; each knows its letter. */
  attemptGroup: "ganger-attempt-group",
  attempt: "ganger-attempt",
  /** The provider that reviews the job once its agent finishes. */
  reviewedBy: "ganger-reviewed-by",
} as const;

function isLevel(value: string | undefined): value is JobActionLevel {
  return value !== undefined && (JOB_ACTION_LEVELS as readonly string[]).includes(value);
}

/** A job's levels: its own labels where it has them, the defaults for the rest. */
export function readJobPermissions(
  labels: Record<string, string> | undefined,
  defaults: JobPermissions = DEFAULT_JOB_PERMISSIONS,
): JobPermissions {
  const permissions = { ...defaults };
  for (const action of JOB_ACTIONS) {
    const value = labels?.[JOB_LABELS.permission(action)];
    if (isLevel(value)) permissions[action] = value;
  }
  return permissions;
}

function readPositive(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function readJobLimits(
  labels: Record<string, string> | undefined,
  defaults: JobLimits = DEFAULT_JOB_LIMITS,
): JobLimits {
  return {
    minutes: readPositive(labels?.[JOB_LABELS.stopMinutes], defaults.minutes),
    tokens: readPositive(labels?.[JOB_LABELS.stopTokens], defaults.tokens),
  };
}

const PUSH_COMMAND =
  /(^|\s)(git\s+push|gh\s+pr\s+(create|merge|ready)|gh\s+repo\s+(create|fork)|glab\s+mr\s+(create|merge)|tea\s+pr\s+create)(\s|$)/;
const COMMIT_COMMAND =
  /(^|\s)git\s+(commit|add|rm|mv|restore\s+--staged|stash|tag|switch\s+-c|checkout\s+-b|branch|merge|rebase|cherry-pick|revert)(\s|$)/;
const INSTALL_COMMAND =
  /(^|\s)((npm|pnpm|cnpm)\s+(install|i|add|ci|update|up)|yarn(\s+(add|install|up|upgrade)|$)|bun\s+(install|i|add)|npx\s+--yes|pip3?\s+install|python3?\s+-m\s+pip\s+install|uv\s+(add|pip\s+install|sync)|poetry\s+(add|install)|pipx\s+install|cargo\s+(add|install|fetch)|go\s+(get|install|mod\s+download)|gem\s+install|bundle(\s+install|$)|composer\s+(install|require|update)|dotnet\s+(add|restore)|brew\s+install|(sudo\s+)?(apt|apt-get|dnf|yum|pacman|zypper|apk)\s+(install|add|-S))(\s|$)/;

/** Splits a shell line at `&&`, `||`, `;` and pipes, so `cd x && npm i` reads as an install. */
function commandParts(command: string): string[] {
  return command
    .split(/&&|\|\||;|\|/)
    .map((part) => part.trim().replace(/^\(+|\)+$/g, ""))
    .filter(Boolean);
}

const STRICTNESS: Record<JobAction, number> = { edit: 0, run: 1, commit: 2, install: 3, push: 4 };

/** The kind of action a shell command is; a line of several commands counts as its strictest. */
export function classifyJobCommand(command: string): JobAction {
  let action: JobAction = "run";
  for (const part of commandParts(command)) {
    let kind: JobAction = "run";
    if (PUSH_COMMAND.test(part)) kind = "push";
    else if (INSTALL_COMMAND.test(part)) kind = "install";
    else if (COMMIT_COMMAND.test(part)) kind = "commit";
    if (STRICTNESS[kind] > STRICTNESS[action]) action = kind;
  }
  return action;
}

const REGISTRIES: { pattern: RegExp; host: string }[] = [
  { pattern: /(^|\s)(npm|pnpm|cnpm|npx)\s/, host: "registry.npmjs.org" },
  { pattern: /(^|\s)yarn(\s|$)/, host: "registry.yarnpkg.com" },
  { pattern: /(^|\s)bun\s/, host: "registry.npmjs.org" },
  { pattern: /(^|\s)(pip3?|uv|poetry|pipx)\s|python3?\s+-m\s+pip/, host: "pypi.org" },
  { pattern: /(^|\s)cargo\s/, host: "crates.io" },
  { pattern: /(^|\s)go\s/, host: "proxy.golang.org" },
  { pattern: /(^|\s)(gem|bundle)(\s|$)/, host: "rubygems.org" },
  { pattern: /(^|\s)composer\s/, host: "repo.packagist.org" },
  { pattern: /(^|\s)dotnet\s/, host: "api.nuget.org" },
];

/** The registry an install command would download from, when it is a known package manager. */
export function installRegistryHost(command: string): string | null {
  for (const part of commandParts(command)) {
    if (!INSTALL_COMMAND.test(part)) continue;
    const registry = REGISTRIES.find((entry) => entry.pattern.test(part));
    if (registry) return registry.host;
  }
  return null;
}

export const JobCheckpointSchema = z.object({
  id: z.string(),
  at: z.string(),
  /** `start` is the state before the agent changed anything; `restore` is taken before going back. */
  kind: z.enum(["start", "turn", "restore"]),
  /** What changed, in the agent's or the commit's words; empty when there is nothing to say. */
  label: z.string(),
  head: z.string().nullable(),
});
export type JobCheckpoint = z.infer<typeof JobCheckpointSchema>;

export const JobStateSchema = z.object({
  agentId: z.string(),
  /** Time the agent has spent working, not counting the turn running now. */
  runningMs: z.number(),
  /** When the turn running now began, or null when the agent is idle. */
  turnStartedAt: z.string().nullable(),
  tokens: z.number(),
  /** Set when the job stopped by itself, until the next turn starts. */
  stopped: z.object({ reason: z.enum(["time", "tokens"]), at: z.string() }).nullable(),
  checkpoints: z.array(JobCheckpointSchema),
  /** The levels and limits in force: the job's own where it set them, the defaults otherwise. */
  permissions: z.object({
    edit: z.enum(JOB_ACTION_LEVELS),
    run: z.enum(JOB_ACTION_LEVELS),
    install: z.enum(JOB_ACTION_LEVELS),
    commit: z.enum(JOB_ACTION_LEVELS),
    push: z.enum(JOB_ACTION_LEVELS),
  }),
  limits: z.object({ minutes: z.number(), tokens: z.number() }),
});
export type JobState = z.infer<typeof JobStateSchema>;
