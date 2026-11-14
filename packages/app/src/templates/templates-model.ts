import type { JobTemplate, TemplateSchedule } from "@ganger/protocol/messages";
import { dateLocale, type JobsText } from "@/jobs/jobs-model";

/** How often a template runs, as the editor offers it. */
export type ScheduleChoice = "none" | "daily" | "weekdays" | `day-${number}`;

export const DAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
/** Monday first, the way the week reads in Britain and most of Europe. */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;
const WEEKDAYS = [1, 2, 3, 4, 5];

export const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

export function scheduleChoice(schedule: TemplateSchedule | null): ScheduleChoice {
  if (!schedule) return "none";
  const days = [...new Set(schedule.days)].sort((a, b) => a - b);
  if (days.length === 7) return "daily";
  if (days.join(",") === WEEKDAYS.join(",")) return "weekdays";
  if (days.length === 1) return `day-${days[0]}`;
  return "daily";
}

export function scheduleFromChoice(choice: ScheduleChoice, time: string): TemplateSchedule | null {
  if (choice === "none") return null;
  if (choice === "daily") return { days: [0, 1, 2, 3, 4, 5, 6], time };
  if (choice === "weekdays") return { days: [...WEEKDAYS], time };
  return { days: [Number(choice.slice(4))], time };
}

/** Accepts 9:00, 0900 or 09.00 and gives 09:00; null when it is not a time of day. */
export function normalizeTime(input: string): string | null {
  const digits = input.trim().replace(/[.\s]/g, ":");
  const match = /^(\d{1,2}):?(\d{2})$/.exec(digits);
  if (!match) return null;
  const time = `${match[1]!.padStart(2, "0")}:${match[2]}`;
  return TIME_PATTERN.test(time) ? time : null;
}

/** "Mondays 09:00", "Weekdays 09:00", "Every day 09:00", or the short day names for a mix. */
export function describeSchedule(schedule: TemplateSchedule, language: string): JobsText {
  const choice = scheduleChoice(schedule);
  const days = [...new Set(schedule.days)].sort((a, b) => a - b);
  if (days.length === 7)
    return { key: "templates.schedule.daily", values: { time: schedule.time } };
  if (choice === "weekdays") {
    return { key: "templates.schedule.weekdays", values: { time: schedule.time } };
  }
  if (days.length === 1) {
    return { key: `templates.schedule.on.${DAY_KEYS[days[0]!]}`, values: { time: schedule.time } };
  }
  const format = new Intl.DateTimeFormat(dateLocale(language), { weekday: "short" });
  // 4 January 1970 was a Sunday, so day n of that week has the name for n.
  const names = WEEK_ORDER.filter((day) => days.includes(day)).map((day) =>
    format.format(new Date(Date.UTC(1970, 0, 4 + day, 12))),
  );
  return {
    key: "templates.schedule.days",
    values: { days: names.join(", "), time: schedule.time },
  };
}

/** The letter in the agent's small square, as the boards draw Codex and Claude Code. */
export function agentBadge(provider: string, name: string): string {
  if (provider === "codex") return "X";
  return (name.trim()[0] ?? "?").toUpperCase();
}

/** Templates in the order they were made, so a new one lands at the end. */
export function sortTemplates(templates: readonly JobTemplate[]): JobTemplate[] {
  return [...templates].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}

/** Cards in rows of three, so each row's cards share a height as the board's grid does. */
export function inRows<T>(items: readonly T[], size: number): T[][] {
  const rows: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    rows.push(items.slice(index, index + size));
  }
  return rows;
}
