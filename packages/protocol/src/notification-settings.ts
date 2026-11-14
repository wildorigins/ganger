import { z } from "zod";

/**
 * What Ganger tells the user about their jobs, and the hours it keeps quiet. The daemon keeps
 * these so every device the user signs in from follows the same choices.
 */

const ClockTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const QuietHoursWeekendsSchema = z.enum(["quiet-all-day", "same-as-weekdays"]);
export type QuietHoursWeekends = z.infer<typeof QuietHoursWeekendsSchema>;

// Every field is optional on the wire: a daemon fills in the defaults, and a patch names only
// what changed.
export const QuietHoursWireSchema = z.object({
  enabled: z.boolean().optional(),
  from: ClockTimeSchema.optional(),
  to: ClockTimeSchema.optional(),
  weekends: QuietHoursWeekendsSchema.optional(),
  holdNewJobs: z.boolean().optional(),
});

export const NotificationSettingsWireSchema = z.object({
  jobNeedsMe: z.boolean().optional(),
  jobReadyToReview: z.boolean().optional(),
  jobFailed: z.boolean().optional(),
  jobMerged: z.boolean().optional(),
  playSound: z.boolean().optional(),
  quietHours: QuietHoursWireSchema.optional(),
});

export type NotificationSettingsWire = z.infer<typeof NotificationSettingsWireSchema>;

export interface QuietHours {
  enabled: boolean;
  /** Local time the quiet window starts, "HH:MM". */
  from: string;
  /** Local time it ends, "HH:MM". Earlier than `from` means it runs past midnight. */
  to: string;
  weekends: QuietHoursWeekends;
  /** New jobs and scheduled templates wait for the window to end. */
  holdNewJobs: boolean;
}

export interface NotificationSettings {
  jobNeedsMe: boolean;
  jobReadyToReview: boolean;
  jobFailed: boolean;
  jobMerged: boolean;
  playSound: boolean;
  quietHours: QuietHours;
}

// Quiet hours start switched off, so nobody wonders why a notification never came; the times
// are the ones the settings page offers first.
export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  jobNeedsMe: true,
  jobReadyToReview: true,
  jobFailed: true,
  jobMerged: false,
  playSound: false,
  quietHours: {
    enabled: false,
    from: "18:00",
    to: "09:00",
    weekends: "quiet-all-day",
    holdNewJobs: true,
  },
};

export function resolveNotificationSettings(
  wire: NotificationSettingsWire | null | undefined,
): NotificationSettings {
  const defaults = DEFAULT_NOTIFICATION_SETTINGS;
  const parsed = NotificationSettingsWireSchema.safeParse(wire ?? {});
  const value = parsed.success ? parsed.data : {};
  const quiet = value.quietHours ?? {};
  return {
    jobNeedsMe: value.jobNeedsMe ?? defaults.jobNeedsMe,
    jobReadyToReview: value.jobReadyToReview ?? defaults.jobReadyToReview,
    jobFailed: value.jobFailed ?? defaults.jobFailed,
    jobMerged: value.jobMerged ?? defaults.jobMerged,
    playSound: value.playSound ?? defaults.playSound,
    quietHours: {
      enabled: quiet.enabled ?? defaults.quietHours.enabled,
      from: quiet.from ?? defaults.quietHours.from,
      to: quiet.to ?? defaults.quietHours.to,
      weekends: quiet.weekends ?? defaults.quietHours.weekends,
      holdNewJobs: quiet.holdNewJobs ?? defaults.quietHours.holdNewJobs,
    },
  };
}

export function mergeNotificationSettings(
  current: NotificationSettingsWire | null | undefined,
  patch: NotificationSettingsWire,
): NotificationSettings {
  const base = resolveNotificationSettings(current);
  return resolveNotificationSettings({
    ...base,
    ...patch,
    quietHours: { ...base.quietHours, ...patch.quietHours },
  });
}

function minutesOf(time: string): number {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

function isWeekend(date: Date): boolean {
  const day = date.getDay();
  return day === 0 || day === 6;
}

/** Whether `date`, in the PC's local time, falls in the quiet window. */
export function isQuietTime(quietHours: QuietHours, date: Date): boolean {
  if (!quietHours.enabled) return false;
  if (quietHours.weekends === "quiet-all-day" && isWeekend(date)) return true;
  const from = minutesOf(quietHours.from);
  const to = minutesOf(quietHours.to);
  if (from === to) return false;
  const now = date.getHours() * 60 + date.getMinutes();
  return from < to ? now >= from && now < to : now >= from || now < to;
}

/**
 * The first moment after `date` that is not quiet, to the minute, or null when quiet hours are
 * off or `date` is not quiet. A week is the longest any window can run.
 */
export function quietTimeEndsAt(quietHours: QuietHours, date: Date): Date | null {
  if (!isQuietTime(quietHours, date)) return null;
  const probe = new Date(date);
  probe.setSeconds(0, 0);
  for (let step = 0; step < 7 * 24 * 60; step += 1) {
    probe.setMinutes(probe.getMinutes() + 1);
    if (!isQuietTime(quietHours, probe)) return probe;
  }
  return null;
}
