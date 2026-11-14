import type { TFunction } from "i18next";

/** When a comment was written, the way a person would say it: just now, 5 min ago. */
export function formatCommentTime(at: string | null, now: Date, t: TFunction): string {
  if (!at) return t("review.job.justNow");
  const minutes = Math.floor((now.getTime() - new Date(at).getTime()) / 60_000);
  if (!Number.isFinite(minutes) || minutes < 1) return t("review.job.justNow");
  if (minutes < 60) return t("review.job.minutesAgo", { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("review.job.hoursAgo", { count: hours });
  return t("review.job.daysAgo", { count: Math.floor(hours / 24) });
}

/** How long a job ran: from its start to when it last did something. */
export function formatJobDuration(start: Date, end: Date, t: TFunction): string {
  const minutes = Math.max(1, Math.round((end.getTime() - start.getTime()) / 60_000));
  if (minutes < 60) return t("review.job.durationMinutes", { count: minutes });
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0
    ? t("review.job.durationHours", { count: hours })
    : t("review.job.durationHoursMinutes", { hours, minutes: rest });
}
