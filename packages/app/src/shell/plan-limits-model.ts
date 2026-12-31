import type { TFunction } from "i18next";
import type { LocalModelRuntimePayload } from "@ganger/protocol/messages";
import { clampPct, formatAmount, formatPct } from "@/usage/format";
import { usedPercent } from "@ganger/protocol/planned-jobs";
import { effectiveUsagePins, type UsagePreferences } from "@/usage/preferences";
import type { UsageBalance, UsageReportEntry, UsageTone, UsageWindow } from "@/usage/types";

/** One limit line inside an agent's block: a window with its bar, or an amount spent. */
export type PlanLimitLine =
  | { kind: "window"; key: string; label: string; value: string; percent: number; tone: UsageTone }
  | { kind: "amount"; key: string; label: string; value: string };

/** One signed-in agent, or a model on this PC, as the Plan limits popover lists it. */
export interface PlanLimitBlock {
  key: string;
  name: string;
  plan: string | null;
  lines: PlanLimitLine[];
  /** A sentence instead of lines, for something with no limits or no report. */
  note: string | null;
  /** The agent to sign in to again, once its sign-in cannot be renewed. */
  signIn: string | null;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

// The boards name windows by what they cover rather than the source's own label.
const WINDOW_LABEL_KEYS: Record<string, string> = {
  five_hour: "shell.limits.fiveHour",
  session: "shell.limits.fiveHour",
  weekly: "shell.limits.thisWeek",
  week: "shell.limits.thisWeek",
  seven_day: "shell.limits.thisWeek",
  monthly: "shell.limits.thisMonth",
  month: "shell.limits.thisMonth",
};

export function planWindowLabel(window: Pick<UsageWindow, "id" | "label">, t: TFunction): string {
  const key = WINDOW_LABEL_KEYS[window.id];
  return key ? t(key) : window.label;
}

/**
 * "resets in 1 h 40 min" within a day, "resets Monday" within a week, "resets 3 Dec" after that.
 */
export function formatPlanReset(
  iso: string | null | undefined,
  now: number,
  t: TFunction,
  locale: string | undefined,
): string | null {
  if (!iso) return null;
  const at = new Date(iso);
  const diff = at.getTime() - now;
  if (!Number.isFinite(diff)) return null;
  if (diff <= 0) return t("shell.limits.resetsNow");
  if (diff < DAY_MS) {
    const hours = Math.floor(diff / HOUR_MS);
    const minutes = Math.floor((diff % HOUR_MS) / MINUTE_MS);
    if (hours === 0) return t("shell.limits.resetsInMinutes", { minutes: Math.max(minutes, 1) });
    if (minutes === 0) return t("shell.limits.resetsInHours", { hours });
    return t("shell.limits.resetsInHoursMinutes", { hours, minutes });
  }
  if (diff < 7 * DAY_MS) {
    return t("shell.limits.resetsOn", {
      day: at.toLocaleDateString(locale, { weekday: "long" }),
    });
  }
  return t("shell.limits.resetsOn", {
    day: at.toLocaleDateString(locale, { day: "numeric", month: "short" }),
  });
}

function windowLine(
  window: UsageWindow,
  now: number,
  t: TFunction,
  locale: string | undefined,
): PlanLimitLine | null {
  const used = usedPercent(window);
  if (used === null) return null;
  const percent = formatPct(used, locale);
  const reset = formatPlanReset(window.resetsAt, now, t, locale);
  return {
    kind: "window",
    key: window.id,
    label: planWindowLabel(window, t),
    value: reset ? t("shell.limits.percentAndReset", { percent, reset }) : percent,
    percent: clampPct(used),
    tone: window.tone ?? "default",
  };
}

function balanceLine(balance: UsageBalance, t: TFunction, locale: string | undefined) {
  const amount = (value: number) => formatAmount(value, balance.unit, locale);
  let value: string | null = null;
  if (balance.used != null && balance.limit != null) {
    value = t("shell.limits.spentOfCap", {
      used: amount(balance.used),
      cap: amount(balance.limit),
    });
  } else if (balance.remaining != null) {
    value = t("shell.limits.left", { amount: amount(balance.remaining) });
  } else if (balance.used != null) {
    value = amount(balance.used);
  }
  if (value === null) return null;
  return { kind: "amount" as const, key: balance.id, label: balance.label, value };
}

/** Whether the agent's sign-in needs the user, and what to say while Ganger renews it. */
function signInState(
  entry: UsageReportEntry,
  t: TFunction,
): { signIn: string | null; note: string | null } {
  if (entry.report.status !== "unavailable" || entry.report.problem.kind === "no_quota")
    return { signIn: null, note: null };
  const { problem } = entry.report;
  if (problem.signIn) return { signIn: problem.signIn, note: t("providerUsage.signedOut") };
  return { signIn: null, note: problem.renewFailed ? t("providerUsage.renewFailed") : null };
}

function accountName(entry: UsageReportEntry): string {
  return entry.account.label ? `${entry.sourceLabel} (${entry.account.label})` : entry.sourceLabel;
}

/** Every signed-in agent's limits, then each model server running on this PC. */
export function buildPlanLimitBlocks(input: {
  reports: readonly UsageReportEntry[];
  runtimes: readonly LocalModelRuntimePayload[];
  now: number;
  t: TFunction;
  locale?: string;
}): PlanLimitBlock[] {
  const { reports, runtimes, now, t, locale } = input;
  const blocks: PlanLimitBlock[] = reports.map((entry) => {
    const report =
      entry.report.status === "available" ? entry.report : (entry.lastSuccessful?.report ?? null);
    const { signIn, note: problemNote } = signInState(entry, t);
    if (!report) {
      return {
        key: entry.id,
        name: accountName(entry),
        plan: null,
        lines: [],
        note: problemNote ?? t("shell.limits.noReport"),
        signIn,
      };
    }
    const lines: PlanLimitLine[] = [];
    for (const window of report.windows) {
      const line = windowLine(window, now, t, locale);
      if (line) lines.push(line);
    }
    for (const balance of report.balances ?? []) {
      const line = balanceLine(balance, t, locale);
      if (line) lines.push(line);
    }
    return {
      key: entry.id,
      name: accountName(entry),
      plan: report.planLabel ?? null,
      lines,
      note: problemNote ?? (lines.length === 0 ? t("shell.limits.noLimits") : null),
      signIn,
    };
  });
  for (const runtime of runtimes) {
    if (!runtime.installed || !runtime.running) continue;
    blocks.push({
      key: `local:${runtime.id}`,
      name: runtime.label,
      plan: t("shell.limits.onThisPc"),
      lines: [],
      note: t("shell.limits.freeAndUnlimited"),
      signIn: null,
    });
  }
  return blocks;
}

/**
 * The header's one figure: the fullest of the windows the user follows (their pins, or each
 * source's summary windows), as "62% of Claude limit". Null while there is none.
 */
export function summarizeHeaderLimit(
  reports: readonly UsageReportEntry[],
  preferences: UsagePreferences,
): { percent: number; source: string } | null {
  const pins = effectiveUsagePins(preferences, reports);
  let top: { percent: number; source: string } | null = null;
  for (const entry of reports) {
    if (entry.report.status !== "available") continue;
    for (const window of entry.report.windows) {
      const followed = pins.some(
        (pin) => pin.sourceId === entry.sourceId && pin.windowId === window.id,
      );
      const used = followed ? usedPercent(window) : null;
      if (used === null) continue;
      if (!top || used > top.percent) top = { percent: clampPct(used), source: entry.sourceLabel };
    }
  }
  return top;
}
