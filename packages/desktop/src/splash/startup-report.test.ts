import { describe, expect, it } from "vitest";
import { createStartupMarks } from "./startup-marks.js";
import { readStartupReport } from "./startup-report.js";

describe("readStartupReport", () => {
  it("keeps only valid fields", () => {
    expect(
      readStartupReport({
        checkingAgents: true,
        runningJobs: 3.7,
        failure: "service",
        language: "fr",
        extra: 1,
      }),
    ).toEqual({ checkingAgents: true, runningJobs: 3, failure: "service", language: "fr" });
    expect(
      readStartupReport({ runningJobs: -1, failure: "boom", language: "de", checkingAgents: 1 }),
    ).toEqual({});
    expect(readStartupReport(null)).toEqual({});
    expect(readStartupReport({ failure: null })).toEqual({ failure: null });
  });
});

describe("createStartupMarks", () => {
  it("logs each mark in milliseconds since the process started", () => {
    const lines: Array<[string, Record<string, unknown>]> = [];
    const marks = createStartupMarks({
      info: (message, details) => lines.push([message, details]),
      now: () => 412.6,
      wallClock: () => Date.parse("2026-11-14T09:00:01.000Z"),
    });
    marks.markProcessStart();
    marks.mark("splash shown", { reason: "slow" });
    expect(lines).toEqual([
      [
        "[startup] process start",
        { startedAt: "2026-11-14T09:00:00.587Z", sinceProcessStartMs: 413 },
      ],
      ["[startup] splash shown", { sinceProcessStartMs: 413, reason: "slow" }],
    ]);
  });
});
