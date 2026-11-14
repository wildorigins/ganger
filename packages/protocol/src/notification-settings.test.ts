import { describe, expect, it } from "vitest";
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  isQuietTime,
  mergeNotificationSettings,
  quietTimeEndsAt,
  resolveNotificationSettings,
  type QuietHours,
} from "./notification-settings.js";

const evenings: QuietHours = {
  enabled: true,
  from: "18:00",
  to: "09:00",
  weekends: "quiet-all-day",
  holdNewJobs: true,
};

// 2026-11-11 is a Wednesday, 2026-11-14 a Saturday.
const wednesday = (time: string) => new Date(`2026-11-11T${time}:00`);
const saturday = (time: string) => new Date(`2026-11-14T${time}:00`);

describe("resolveNotificationSettings", () => {
  it("fills every missing value with its default", () => {
    expect(resolveNotificationSettings(undefined)).toEqual(DEFAULT_NOTIFICATION_SETTINGS);
    expect(resolveNotificationSettings({ jobMerged: true, quietHours: { from: "20:00" } })).toEqual(
      {
        ...DEFAULT_NOTIFICATION_SETTINGS,
        jobMerged: true,
        quietHours: { ...DEFAULT_NOTIFICATION_SETTINGS.quietHours, from: "20:00" },
      },
    );
  });

  it("ignores a value that does not parse rather than failing", () => {
    expect(
      resolveNotificationSettings({ quietHours: { from: "25:00" } } as never).quietHours.from,
    ).toBe("18:00");
  });

  it("merges a patch into the quiet hours without losing the rest", () => {
    const merged = mergeNotificationSettings(
      { quietHours: { enabled: true, from: "19:00" } },
      { quietHours: { to: "07:30" } },
    );
    expect(merged.quietHours).toMatchObject({ enabled: true, from: "19:00", to: "07:30" });
  });
});

describe("isQuietTime", () => {
  it("is never quiet while quiet hours are off", () => {
    expect(isQuietTime({ ...evenings, enabled: false }, wednesday("23:00"))).toBe(false);
  });

  it("runs past midnight when the end is earlier than the start", () => {
    expect(isQuietTime(evenings, wednesday("17:59"))).toBe(false);
    expect(isQuietTime(evenings, wednesday("18:00"))).toBe(true);
    expect(isQuietTime(evenings, wednesday("03:00"))).toBe(true);
    expect(isQuietTime(evenings, wednesday("09:00"))).toBe(false);
  });

  it("keeps a window inside one day", () => {
    const lunch = { ...evenings, from: "12:00", to: "13:00" };
    expect(isQuietTime(lunch, wednesday("12:30"))).toBe(true);
    expect(isQuietTime(lunch, wednesday("13:00"))).toBe(false);
  });

  it("keeps weekends quiet all day only when asked", () => {
    expect(isQuietTime(evenings, saturday("12:00"))).toBe(true);
    expect(isQuietTime({ ...evenings, weekends: "same-as-weekdays" }, saturday("12:00"))).toBe(
      false,
    );
  });
});

describe("quietTimeEndsAt", () => {
  it("is null outside the window", () => {
    expect(quietTimeEndsAt(evenings, wednesday("12:00"))).toBeNull();
  });

  it("is the next morning on a weekday night", () => {
    expect(quietTimeEndsAt(evenings, wednesday("22:15"))).toEqual(new Date("2026-11-12T09:00:00"));
  });

  it("waits for Monday morning over a quiet weekend", () => {
    expect(quietTimeEndsAt(evenings, saturday("10:00"))).toEqual(new Date("2026-11-16T09:00:00"));
  });
});
