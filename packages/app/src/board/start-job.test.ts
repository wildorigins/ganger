import { describe, expect, it } from "vitest";
import type { AggregatedAgent } from "@/hooks/use-aggregated-agents";
import {
  DEFAULT_RUNNER_POLICY,
  planPercentFrom,
  providerForJob,
  readyWaitingJobs,
  type RunnerPolicy,
  type WaitingJob,
} from "@ganger/protocol/planned-jobs";
import { describePausePolicy } from "@/board/start-job";
import type { UsageReportEntry } from "@/usage/types";

function job(id: string, overrides: Partial<WaitingJob> = {}): WaitingJob {
  return {
    id,
    planId: "p1",
    planTitle: "Booking reminders",
    serverId: "s1",
    projectKey: "booking-app",
    projectName: "booking-app",
    title: id,
    part: 1,
    parts: 3,
    after: [],
    createdAt: "2026-11-14T10:00:00Z",
    projectId: "proj",
    repoRoot: "/home/dan/booking-app",
    provider: "claude",
    prompt: "Do it",
    ownWorkspace: true,
    ignoreSlots: false,
    ...overrides,
  };
}

function working(id: string, labels: Record<string, string> = {}): AggregatedAgent {
  return {
    id,
    serverId: "s1",
    status: "running",
    turn: { phase: "idle", cancellationRequestId: null },
    lastActivityAt: new Date(),
    createdAt: new Date(),
    labels,
  } as unknown as AggregatedAgent;
}

function policy(overrides: Partial<RunnerPolicy> = {}): RunnerPolicy {
  return { ...DEFAULT_RUNNER_POLICY, ...overrides };
}

describe("the job runner", () => {
  it("never starts more jobs than the slots allow, not counting planners and reviewers", () => {
    const agents = [
      working("a"),
      working("planner", { "ganger-planner": "1" }),
      working("reviewer", { "ganger-reviewer": "1" }),
    ];
    const ready = readyWaitingJobs(
      [job("j1"), job("j2"), job("j3")],
      agents,
      policy({ maxRunning: 2 }),
    );
    expect(ready.map((entry) => entry.id)).toEqual(["j1"]);
  });

  it("pauses a job whose agent's plan is past the level, or moves it to the fallback agent", () => {
    const full = policy({
      pauseAtPercent: 90,
      planPercent: (provider) => (provider === "claude" ? 92 : 40),
    });
    expect(readyWaitingJobs([job("j1")], [], full)).toEqual([]);
    const withFallback = { ...full, fallbackProvider: "codex" };
    expect(readyWaitingJobs([job("j1")], [], withFallback)[0]?.provider).toBe("codex");
    expect(providerForJob({ ...full, pauseAtPercent: 100 }, "claude")).toBe("claude");
    expect(providerForJob({ ...withFallback, planPercent: () => 95 }, "claude")).toBeNull();
    expect(providerForJob({ ...full, planPercent: () => null }, "claude")).toBe("claude");
  });

  it("reads a provider's fullest window from the usage reports", () => {
    const reports = [
      {
        sourceId: "claude",
        report: {
          status: "available",
          windows: [
            { id: "five_hour", usedPct: 40 },
            { id: "weekly", remainingPct: 12 },
          ],
        },
      },
    ] as unknown as UsageReportEntry[];
    expect(planPercentFrom(reports)("claude")).toBe(88);
    expect(planPercentFrom(reports)("codex")).toBeNull();
  });

  it("describes the pause for the Plan limits popover", () => {
    const t = ((key: string, values?: { percent?: string }) =>
      `${key}${values?.percent ? ` ${values.percent}` : ""}`) as never;
    const pct = (percent: number) => `${percent}%`;
    expect(describePausePolicy({ pausePlanAtPercent: 90, fallbackProvider: "codex" }, t, pct)).toBe(
      "job.limits.pauseThenFallback 90%",
    );
    expect(describePausePolicy({ pausePlanAtPercent: 80, fallbackProvider: null }, t, pct)).toBe(
      "job.limits.pauseThenWait 80%",
    );
    expect(describePausePolicy({ pausePlanAtPercent: 100, fallbackProvider: null }, t, pct)).toBe(
      "job.limits.neverPause",
    );
  });
});
