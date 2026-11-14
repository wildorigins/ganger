import type { JobHistoryEntry, JobOutcome } from "@ganger/protocol/messages";

/** Copy the screens translate: an i18n key and the values it takes. */
export interface JobsText {
  key: string;
  values?: Record<string, string | number>;
}

export type OutcomeTone = "merged" | "muted" | "warning" | "danger" | "running" | "success";

export const OUTCOME_TONE: Record<JobOutcome, OutcomeTone> = {
  merged: "merged",
  merged_after_changes: "merged",
  not_kept: "muted",
  thrown_away: "muted",
  stopped: "warning",
  stopped_at_limit: "warning",
  finished: "success",
  working: "running",
  needs_you: "danger",
  review: "warning",
};

export const OUTCOME_KEY: Record<JobOutcome, string> = {
  merged: "jobs.outcome.merged",
  merged_after_changes: "jobs.outcome.mergedAfterChanges",
  not_kept: "jobs.outcome.notKept",
  thrown_away: "jobs.outcome.thrownAway",
  stopped: "jobs.outcome.stopped",
  stopped_at_limit: "jobs.outcome.stoppedAtLimit",
  finished: "jobs.outcome.finished",
  working: "jobs.outcome.working",
  needs_you: "jobs.outcome.needsYou",
  review: "jobs.outcome.review",
};

/** Agents that run a model on this PC, whose tokens cost nothing. */
const LOCAL_PROVIDERS = /ollama|lmstudio|lm-studio|llama\.?cpp/i;

export function isLocalProvider(provider: string): boolean {
  return LOCAL_PROVIDERS.test(provider);
}

/** "71k", "1.2M", or "free" for a model on this PC. Null when nothing was counted. */
export function formatTokens(job: Pick<JobHistoryEntry, "provider" | "tokens">): JobsText | null {
  if (isLocalProvider(job.provider)) return { key: "jobs.tokens.free" };
  if (job.tokens === null) return null;
  if (job.tokens >= 1_000_000) {
    const millions = Math.round(job.tokens / 100_000) / 10;
    return { key: "jobs.tokens.millions", values: { count: millions } };
  }
  if (job.tokens >= 1_000) {
    return { key: "jobs.tokens.thousands", values: { count: Math.round(job.tokens / 1_000) } };
  }
  return { key: "jobs.tokens.exact", values: { count: job.tokens } };
}

/** "+40 −9", with a true minus sign as git shows it. */
export function formatChanges(changes: JobHistoryEntry["changes"]): string | null {
  if (!changes) return null;
  return `+${changes.added} −${changes.removed}`;
}

/**
 * Product names as Wild OS writes them. The provider list calls Claude Code "Claude", and a local
 * runtime the host has not described yet has only its id.
 */
const AGENT_NAMES: Record<string, string> = {
  claude: "Claude Code",
  ollama: "Ollama",
  lmstudio: "LM Studio",
};

export function agentName(provider: string, providerLabel: string): string {
  const known = AGENT_NAMES[provider];
  if (known && (provider === "claude" || providerLabel === provider)) return known;
  return providerLabel;
}

/** The agent column: its name, and the model for a model on this PC, without its size tag. */
export function formatAgent(
  job: Pick<JobHistoryEntry, "provider" | "model">,
  providerLabel: string,
): string {
  const name = agentName(job.provider, providerLabel);
  if (!isLocalProvider(job.provider) || !job.model) return name;
  return `${name} · ${job.model.replace(/:[^:]*$/, "")}`;
}

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * When it finished, the way people say it: minutes or hours ago today, then Yesterday, then the
 * weekday for the past week, then the date.
 */
/** English here is British English, so dates read "6 Nov". */
export function dateLocale(language: string): string {
  return language === "en" ? "en-GB" : language;
}

export function formatFinished(finishedAt: string, now: Date, language: string): JobsText {
  const locale = dateLocale(language);
  const at = new Date(finishedAt);
  const minutes = Math.max(0, Math.floor((now.getTime() - at.getTime()) / 60_000));
  const days = Math.round((startOfDay(now) - startOfDay(at)) / DAY_MS);
  if (days <= 0) {
    if (minutes < 1) return { key: "jobs.finished.now" };
    if (minutes < 60) return { key: "jobs.finished.minutes", values: { count: minutes } };
    return { key: "jobs.finished.hours", values: { count: Math.floor(minutes / 60) } };
  }
  if (days === 1) return { key: "jobs.finished.yesterday" };
  if (days < 7) {
    return {
      key: "jobs.finished.date",
      values: { date: new Intl.DateTimeFormat(locale, { weekday: "short" }).format(at) },
    };
  }
  const sameYear = at.getFullYear() === now.getFullYear();
  return {
    key: "jobs.finished.date",
    values: {
      date: new Intl.DateTimeFormat(locale, {
        day: "numeric",
        month: "short",
        ...(sameYear ? {} : { year: "numeric" }),
      }).format(at),
    },
  };
}

/** Jobs from every host, newest first. */
export function mergeHostJobs(
  hosts: ReadonlyArray<{ serverId: string; jobs: readonly JobHistoryEntry[] }>,
): Array<JobHistoryEntry & { serverId: string }> {
  return hosts
    .flatMap((host) => host.jobs.map((job) => ({ ...job, serverId: host.serverId })))
    .sort((a, b) => Date.parse(b.finishedAt) - Date.parse(a.finishedAt));
}
