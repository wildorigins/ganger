import type { JobState } from "@ganger/protocol/jobs";

/** Time the job's agent has worked, counting the turn running now. */
export function jobRunningMs(state: Pick<JobState, "runningMs" | "turnStartedAt">, now: Date) {
  const current = state.turnStartedAt ? now.getTime() - Date.parse(state.turnStartedAt) : 0;
  return state.runningMs + Math.max(0, current);
}

export function formatTokens(tokens: number): string {
  if (tokens < 1_000) return String(Math.round(tokens));
  if (tokens < 1_000_000) return `${Math.round(tokens / 1_000)}k`;
  return `${(tokens / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}

/** How far the job is towards stopping by itself: the nearer of its time and token limits. */
export function limitPercent(state: JobState, now: Date): number {
  const time = jobRunningMs(state, now) / (state.limits.minutes * 60_000);
  const tokens = state.tokens / state.limits.tokens;
  return Math.min(100, Math.round(Math.max(time, tokens) * 100));
}

export function splitMinutes(ms: number): { hours: number; minutes: number; total: number } {
  const total = Math.floor(ms / 60_000);
  return { hours: Math.floor(total / 60), minutes: total % 60, total };
}

/** A clock time such as 10:42, on the 24-hour clock the boards use. */
export function formatClock(date: Date): string {
  return date.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
}
