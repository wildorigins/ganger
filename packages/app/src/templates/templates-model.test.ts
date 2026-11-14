import { describe, expect, it } from "vitest";
import {
  agentBadge,
  describeSchedule,
  inRows,
  normalizeTime,
  scheduleChoice,
  scheduleFromChoice,
} from "@/templates/templates-model";

describe("schedule choices", () => {
  it("round-trips the editor's choices", () => {
    for (const choice of ["daily", "weekdays", "day-1", "day-5", "day-0"] as const) {
      expect(scheduleChoice(scheduleFromChoice(choice, "09:00"))).toBe(choice);
    }
    expect(scheduleFromChoice("none", "09:00")).toBeNull();
    expect(scheduleChoice(null)).toBe("none");
  });
});

describe("describeSchedule", () => {
  it("reads like the board", () => {
    expect(describeSchedule({ days: [1], time: "09:00" }, "en")).toEqual({
      key: "templates.schedule.on.mon",
      values: { time: "09:00" },
    });
    expect(describeSchedule({ days: [5], time: "16:00" }, "en").key).toBe(
      "templates.schedule.on.fri",
    );
    expect(describeSchedule({ days: [1, 2, 3, 4, 5], time: "08:30" }, "en").key).toBe(
      "templates.schedule.weekdays",
    );
    expect(describeSchedule({ days: [0, 1, 2, 3, 4, 5, 6], time: "07:00" }, "en").key).toBe(
      "templates.schedule.daily",
    );
  });

  it("names a mix of days, Monday first", () => {
    expect(describeSchedule({ days: [4, 1, 0], time: "10:00" }, "en")).toEqual({
      key: "templates.schedule.days",
      values: { days: "Mon, Thu, Sun", time: "10:00" },
    });
  });
});

describe("normalizeTime", () => {
  it("accepts the ways people type a time", () => {
    expect(normalizeTime("9:00")).toBe("09:00");
    expect(normalizeTime("0930")).toBe("09:30");
    expect(normalizeTime("16.45")).toBe("16:45");
    expect(normalizeTime("24:00")).toBeNull();
    expect(normalizeTime("soon")).toBeNull();
  });
});

describe("agentBadge and inRows", () => {
  it("draws Codex as X and others by their first letter", () => {
    expect(agentBadge("codex", "Codex")).toBe("X");
    expect(agentBadge("claude", "Claude Code")).toBe("C");
  });

  it("splits cards into rows", () => {
    expect(inRows([1, 2, 3, 4, 5], 3)).toEqual([
      [1, 2, 3],
      [4, 5],
    ]);
  });
});
