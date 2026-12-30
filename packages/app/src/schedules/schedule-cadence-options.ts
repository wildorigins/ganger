import type { ScheduleCadence } from "@ganger/protocol/schedule/types";
import type { TFunction } from "i18next";
import { i18n } from "@/i18n/i18next";
import { everyMsToParts } from "@/utils/schedule-format";

type CronCadence = Extract<ScheduleCadence, { type: "cron" }>;

export interface CadencePreset {
  id: string;
  expression: string;
}

export const CUSTOM_CRON_PRESET_ID = "custom";

export const CADENCE_PRESETS: CadencePreset[] = [
  { id: "every-minute", expression: "* * * * *" },
  { id: "every-hour", expression: "0 * * * *" },
  { id: "daily-9", expression: "0 9 * * *" },
  { id: "weekdays-9", expression: "0 9 * * 1-5" },
  { id: "mondays-9", expression: "0 9 * * 1" },
];

export function cadencePresetLabel(id: string, t: TFunction = i18n.t): string {
  switch (id) {
    case "every-minute":
      return t("schedules.cadence.everyMinute");
    case "every-hour":
      return t("schedules.cadence.everyHour");
    case "daily-9":
      return t("schedules.cadence.dailyTime", { time: "9:00" });
    case "weekdays-9":
      return t("templates.schedule.weekdays", { time: "9:00" });
    case "mondays-9":
      return t("templates.schedule.on.mon", { time: "9:00" });
    default:
      return t("schedules.cadence.custom");
  }
}

export function resolveCronPresetId(cadence: CronCadence): string {
  const expression = cadence.expression.trim();
  return (
    CADENCE_PRESETS.find((preset) => preset.expression === expression)?.id ?? CUSTOM_CRON_PRESET_ID
  );
}

export function resolveCronPresetDisplay(
  cadence: CronCadence,
  t: TFunction = i18n.t,
): { label: string } {
  return { label: cadencePresetLabel(resolveCronPresetId(cadence), t) };
}

export function normalizeScheduleFormCadence(
  cadence: ScheduleCadence,
  timezone: string,
): CronCadence {
  if (cadence.type === "cron") {
    return { ...cadence, timezone: cadence.timezone ?? timezone };
  }

  return {
    type: "cron",
    expression: everyMsToCronExpression(cadence.everyMs),
    timezone,
  };
}

function everyMsToCronExpression(everyMs: number): string {
  const { value, unit } = everyMsToParts(everyMs);
  if (unit === "minutes") {
    return value === 1 ? "* * * * *" : `*/${Math.min(value, 59)} * * * *`;
  }
  if (unit === "hours") {
    return value === 1 ? "0 * * * *" : `0 */${Math.min(value, 23)} * * *`;
  }
  return value === 1 ? "0 9 * * *" : `0 9 */${Math.min(value, 31)} * *`;
}
