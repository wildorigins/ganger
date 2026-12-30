import type { ScheduleCadence, ScheduleSummary } from "@ganger/protocol/schedule/types";
import { validateCronExpression } from "@ganger/protocol/schedule/cron-expression";
import type { TFunction } from "i18next";
import { i18n } from "@/i18n/i18next";

export type IntervalUnit = "minutes" | "hours" | "days";
type CronCadence = Extract<ScheduleCadence, { type: "cron" }>;

const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = MS_PER_MINUTE * 60;
const MS_PER_DAY = MS_PER_HOUR * 24;

const UNIT_MS: Record<IntervalUnit, number> = {
  minutes: MS_PER_MINUTE,
  hours: MS_PER_HOUR,
  days: MS_PER_DAY,
};

const DAY_LABEL_KEYS = [
  "templates.editor.choices.sun",
  "templates.editor.choices.mon",
  "templates.editor.choices.tue",
  "templates.editor.choices.wed",
  "templates.editor.choices.thu",
  "templates.editor.choices.fri",
  "templates.editor.choices.sat",
] as const;

const CRON_FIELD_KEYS: Record<string, string> = {
  minute: "schedules.cadence.fields.minute",
  hour: "schedules.cadence.fields.hour",
  "day-of-month": "schedules.cadence.fields.dayOfMonth",
  month: "schedules.cadence.fields.month",
  "day-of-week": "schedules.cadence.fields.dayOfWeek",
};

export function isNewAgentSchedule(schedule: ScheduleSummary): boolean {
  return schedule.target.type === "new-agent";
}

export function isHeartbeat(schedule: ScheduleSummary): boolean {
  return schedule.target.type === "agent";
}

export function resolveScheduleTitle(schedule: ScheduleSummary, t: TFunction = i18n.t): string {
  const name = schedule.name?.trim();
  if (name) {
    return name;
  }
  if (schedule.target.type === "new-agent") {
    const configTitle = schedule.target.config.title?.trim();
    if (configTitle) {
      return configTitle;
    }
  }
  const firstPromptLine = schedule.prompt
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (firstPromptLine) {
    return firstPromptLine;
  }
  return isHeartbeat(schedule) ? t("schedules.untitledHeartbeat") : t("schedules.untitledSchedule");
}

export function everyMsToParts(ms: number): { value: number; unit: IntervalUnit } {
  if (!Number.isFinite(ms) || ms <= 0) {
    return { value: 1, unit: "hours" };
  }
  if (ms % MS_PER_DAY === 0) {
    return { value: ms / MS_PER_DAY, unit: "days" };
  }
  if (ms % MS_PER_HOUR === 0) {
    return { value: ms / MS_PER_HOUR, unit: "hours" };
  }
  return { value: Math.max(1, Math.round(ms / MS_PER_MINUTE)), unit: "minutes" };
}

export function partsToEveryMs(value: number, unit: IntervalUnit): number {
  const normalized = Number.isFinite(value) ? Math.max(1, Math.round(value)) : 1;
  return normalized * UNIT_MS[unit];
}

function formatEvery(everyMs: number, t: TFunction): string {
  const { value, unit } = everyMsToParts(everyMs);
  switch (unit) {
    case "minutes":
      return t("schedules.cadence.everyMinutes", { count: value });
    case "hours":
      return t("schedules.cadence.everyHours", { count: value });
    case "days":
      return t("schedules.cadence.everyDays", { count: value });
  }
}

export function formatCadence(cadence: ScheduleCadence, t: TFunction = i18n.t): string {
  if (cadence.type === "every") {
    return formatEvery(cadence.everyMs, t);
  }
  return describeCron(cadence, t) ?? cadence.expression;
}

/**
 * Humanize a handful of common 5-field cron shapes. Returns null when the
 * expression is valid but not one of the recognized patterns (callers fall
 * back to showing the raw expression).
 */
export function describeCron(cadence: CronCadence, t: TFunction = i18n.t): string | null {
  const trimmed = cadence.expression.trim();
  if (validateCron(trimmed) !== null) {
    return null;
  }

  const [minute, hour, dayOfMonth, month, dayOfWeek] = trimmed.split(/\s+/);

  // Only humanize the simple "fixed time" family: literal minute/hour with the
  // date fields either wildcarded or a recognized day-of-week constraint.
  const minuteNum = Number.parseInt(minute, 10);
  const isLiteralMinute = /^\d+$/.test(minute);
  const isWildcardMonth = month === "*";
  const isWildcardDom = dayOfMonth === "*";

  if (minute === "*" && hour === "*" && isWildcardMonth && isWildcardDom && dayOfWeek === "*") {
    return t("schedules.cadence.everyMinute");
  }

  if (!isLiteralMinute || !isWildcardMonth || !isWildcardDom) {
    return null;
  }

  // "Every hour" / "Every hour at :MM"
  if (hour === "*") {
    if (dayOfWeek !== "*") {
      return null;
    }
    return minuteNum === 0
      ? t("schedules.cadence.everyHour")
      : t("schedules.cadence.everyHourAt", { minute: pad2(minuteNum) });
  }

  if (!/^\d+$/.test(hour)) {
    return null;
  }
  const time = `${pad2(Number.parseInt(hour, 10))}:${pad2(minuteNum)}`;
  const timezone = cadence.timezone ?? "UTC";
  const day = describeCronDay(dayOfWeek, t);
  return day ? t("schedules.cadence.dayAt", { day, time, timezone }) : null;
}

function describeCronDay(dayOfWeek: string, t: TFunction): string | null {
  if (dayOfWeek === "*") {
    return t("schedules.cadence.daily");
  }
  if (dayOfWeek === "1-5") {
    return t("templates.editor.choices.weekdays");
  }
  if (dayOfWeek === "0,6" || dayOfWeek === "6,0") {
    return t("schedules.cadence.weekends");
  }
  if (/^\d$/.test(dayOfWeek)) {
    const key = DAY_LABEL_KEYS[Number.parseInt(dayOfWeek, 10)];
    return key ? t(key) : null;
  }
  return null;
}

export function validateCron(expr: string, t: TFunction = i18n.t): string | null {
  const trimmed = expr.trim();
  if (!trimmed) {
    return t("schedules.cadence.errors.required");
  }

  const error = validateCronExpression(trimmed);
  return error === null ? null : translateCronError(error, t);
}

// The protocol package reports cron problems as English sentences and has no
// translations of its own, so its known shapes are recognised here. Anything
// else is shown as it came.
function translateCronError(error: string, t: TFunction): string {
  if (error === "Cron expressions must have 5 fields") {
    return t("schedules.cadence.errors.fieldCount");
  }
  const match = error.match(/^Invalid cron (\S+) (field|value|range|step)(: .+)?$/);
  const fieldKey = match ? CRON_FIELD_KEYS[match[1]] : undefined;
  if (!match || !fieldKey) {
    return error;
  }
  const field = t(fieldKey);
  switch (match[2]) {
    case "field":
      return t("schedules.cadence.errors.field", { field });
    case "value":
      return t("schedules.cadence.errors.value", { field });
    case "range":
      return t("schedules.cadence.errors.range", { field });
    default:
      return match[3]
        ? t("schedules.cadence.errors.stepBase", { field })
        : t("schedules.cadence.errors.step", { field });
  }
}

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

/**
 * Forward-relative description of the next run, e.g. "in 3h", "in 2d", "soon".
 * Returns "" when there is no scheduled next run.
 */
export function formatNextRun(iso: string | null, t: TFunction = i18n.t): string {
  if (!iso) {
    return "";
  }
  const target = new Date(iso).getTime();
  if (Number.isNaN(target)) {
    return "";
  }

  const diffMs = target - Date.now();
  if (diffMs <= 0) {
    return t("schedules.meta.soon");
  }
  if (diffMs < MS_PER_MINUTE) {
    return t("schedules.meta.soon");
  }
  return t("schedules.meta.in", { duration: formatShortDuration(diffMs, t) });
}

function formatShortDuration(durationMs: number, t: TFunction): string {
  if (durationMs < MS_PER_HOUR) {
    const minutes = Math.round(durationMs / MS_PER_MINUTE);
    return t("providerUsage.duration.minutes", { count: minutes, value: minutes });
  }
  if (durationMs < MS_PER_DAY) {
    const hours = Math.round(durationMs / MS_PER_HOUR);
    return t("providerUsage.duration.hours", { count: hours, value: hours });
  }
  const days = Math.round(durationMs / MS_PER_DAY);
  return t("providerUsage.duration.days", { count: days, value: days });
}
