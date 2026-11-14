import { describe, expect, it } from "vitest";
import type { JobState } from "@ganger/protocol/jobs";
import { formatTokens, jobRunningMs, limitPercent, splitMinutes } from "@/board/job-usage";

const state: JobState = {
  agentId: "a1",
  runningMs: 10 * 60_000,
  turnStartedAt: "2026-11-14T10:47:00Z",
  tokens: 182_000,
  stopped: null,
  checkpoints: [],
  permissions: { edit: "allowed", run: "ask", install: "ask", commit: "allowed", push: "never" },
  limits: { minutes: 45, tokens: 500_000 },
};

describe("job usage", () => {
  const now = new Date("2026-11-14T10:51:00Z");

  it("counts the running turn into the time", () => {
    expect(splitMinutes(jobRunningMs(state, now))).toEqual({ hours: 0, minutes: 14, total: 14 });
  });

  it("shows tokens briefly", () => {
    expect(formatTokens(950)).toBe("950");
    expect(formatTokens(182_400)).toBe("182k");
    expect(formatTokens(2_000_000)).toBe("2M");
  });

  it("reads the share of the nearer limit", () => {
    expect(limitPercent(state, now)).toBe(36);
    expect(limitPercent({ ...state, tokens: 0, runningMs: 40 * 60_000 }, now)).toBe(98);
  });
});
