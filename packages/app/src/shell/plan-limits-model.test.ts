import type { TFunction } from "i18next";
import { describe, expect, it } from "vitest";
import { DEFAULT_USAGE_PREFERENCES } from "@/usage/preferences";
import type { UsageReportEntry } from "@/usage/types";
import { buildPlanLimitBlocks, formatPlanReset, summarizeHeaderLimit } from "./plan-limits-model";

// Echoes the key and its values, so the tests read what the model asked to show.
const t = ((key: string, values?: Record<string, unknown>) =>
  values ? `${key} ${JSON.stringify(values)}` : key) as unknown as TFunction;

const NOW = Date.parse("2026-11-09T10:20:00Z");
const HOUR = 3_600_000;

function report(overrides: Partial<UsageReportEntry> = {}): UsageReportEntry {
  return {
    id: "claude-1",
    account: {},
    fetchedAt: "2026-11-09T10:19:00Z",
    sourceId: "claude",
    sourceLabel: "Claude Code",
    report: {
      status: "available",
      planLabel: "Max",
      windows: [
        {
          id: "five_hour",
          label: "Session",
          usedPct: 62,
          summary: true,
          resetsAt: new Date(NOW + HOUR + 40 * 60_000).toISOString(),
        },
        { id: "weekly", label: "Weekly", usedPct: 38 },
      ],
    },
    ...overrides,
  };
}

describe("formatPlanReset", () => {
  it("counts hours and minutes within a day", () => {
    const iso = new Date(NOW + HOUR + 40 * 60_000).toISOString();
    expect(formatPlanReset(iso, NOW, t, "en-GB")).toBe(
      'shell.limits.resetsInHoursMinutes {"hours":1,"minutes":40}',
    );
    expect(formatPlanReset(new Date(NOW + 5 * 60_000).toISOString(), NOW, t, "en-GB")).toBe(
      'shell.limits.resetsInMinutes {"minutes":5}',
    );
  });

  it("names the day within a week", () => {
    const wednesday = "2026-11-11T09:00:00Z";
    expect(formatPlanReset(wednesday, NOW, t, "en-GB")).toBe(
      'shell.limits.resetsOn {"day":"Wednesday"}',
    );
  });

  it("says now for a time that has passed and nothing without a time", () => {
    expect(formatPlanReset("2026-11-09T10:00:00Z", NOW, t, "en-GB")).toBe("shell.limits.resetsNow");
    expect(formatPlanReset(null, NOW, t, "en-GB")).toBeNull();
  });
});

describe("buildPlanLimitBlocks", () => {
  it("lists each window with its share, reset and a bar", () => {
    const [block] = buildPlanLimitBlocks({ reports: [report()], runtimes: [], now: NOW, t });
    expect(block.name).toBe("Claude Code");
    expect(block.plan).toBe("Max");
    expect(block.lines).toEqual([
      expect.objectContaining({
        kind: "window",
        label: "shell.limits.fiveHour",
        percent: 62,
      }),
      expect.objectContaining({ kind: "window", label: "shell.limits.thisWeek", percent: 38 }),
    ]);
    expect(block.note).toBeNull();
  });

  it("shows money spent against a cap", () => {
    const [block] = buildPlanLimitBlocks({
      reports: [
        report({
          sourceLabel: "OpenRouter",
          report: {
            status: "available",
            windows: [],
            balances: [{ id: "month", label: "This month", used: 3.2, limit: 20, unit: "usd" }],
          },
        }),
      ],
      runtimes: [],
      now: NOW,
      t,
      locale: "en-GB",
    });
    expect(block.lines).toEqual([
      {
        kind: "amount",
        key: "month",
        label: "This month",
        value: 'shell.limits.spentOfCap {"used":"US$3.20","cap":"US$20.00"}',
      },
    ]);
  });

  it("asks to sign in again only once the sign-in cannot be renewed", () => {
    const signedOut = report({
      report: {
        status: "unavailable",
        problem: { kind: "rejected", status: 401, signIn: "claude" },
      },
    });
    expect(
      buildPlanLimitBlocks({ reports: [signedOut], runtimes: [], now: NOW, t })[0],
    ).toMatchObject({ note: "providerUsage.signedOut", signIn: "claude", lines: [] });
    const stillShown = report({
      report: {
        status: "unavailable",
        problem: { kind: "rejected", status: 401, signIn: "claude" },
      },
      lastSuccessful: {
        fetchedAt: "2026-11-09T09:00:00Z",
        report: { status: "available", windows: [{ id: "weekly", label: "Weekly", usedPct: 5 }] },
      },
    });
    const block = buildPlanLimitBlocks({ reports: [stillShown], runtimes: [], now: NOW, t })[0];
    expect(block.lines).toHaveLength(1);
    expect(block).toMatchObject({ note: "providerUsage.signedOut", signIn: "claude" });
    const retrying = report({
      report: {
        status: "unavailable",
        problem: { kind: "expired", expiresAt: "2026-11-09T09:00:00Z", renewFailed: true },
      },
    });
    expect(
      buildPlanLimitBlocks({ reports: [retrying], runtimes: [], now: NOW, t })[0],
    ).toMatchObject({ note: "providerUsage.renewFailed", signIn: null });
  });

  it("falls back to the last good report, else says there is none", () => {
    const failed = report({ report: { status: "error", error: "timeout" } });
    expect(buildPlanLimitBlocks({ reports: [failed], runtimes: [], now: NOW, t })[0].note).toBe(
      "shell.limits.noReport",
    );
    const withLast = report({
      report: { status: "error", error: "timeout" },
      lastSuccessful: {
        fetchedAt: "2026-11-09T09:00:00Z",
        report: { status: "available", windows: [{ id: "weekly", label: "Weekly", usedPct: 5 }] },
      },
    });
    expect(
      buildPlanLimitBlocks({ reports: [withLast], runtimes: [], now: NOW, t })[0].lines,
    ).toHaveLength(1);
  });

  it("adds model servers running on this PC as free", () => {
    const blocks = buildPlanLimitBlocks({
      reports: [],
      runtimes: [
        {
          id: "ollama",
          label: "Ollama",
          baseUrl: "http://127.0.0.1:11434/v1",
          installed: true,
          running: true,
          models: [],
        },
        {
          id: "lmstudio",
          label: "LM Studio",
          baseUrl: "http://127.0.0.1:1234/v1",
          installed: true,
          running: false,
          models: [],
        },
      ],
      now: NOW,
      t,
    });
    expect(blocks).toEqual([
      {
        key: "local:ollama",
        name: "Ollama",
        plan: "shell.limits.onThisPc",
        lines: [],
        note: "shell.limits.freeAndUnlimited",
        signIn: null,
      },
    ]);
  });
});

describe("summarizeHeaderLimit", () => {
  it("shows the fullest followed window and its source", () => {
    const codex = report({
      id: "codex-1",
      sourceId: "codex",
      sourceLabel: "Codex",
      report: {
        status: "available",
        windows: [{ id: "weekly", label: "Weekly", usedPct: 18, summary: true }],
      },
    });
    expect(summarizeHeaderLimit([report(), codex], DEFAULT_USAGE_PREFERENCES)).toEqual({
      percent: 62,
      source: "Claude Code",
    });
  });

  it("follows the user's own pins over the summary windows", () => {
    const preferences = {
      ...DEFAULT_USAGE_PREFERENCES,
      pins: [{ sourceId: "claude", windowId: "weekly" }],
    };
    expect(summarizeHeaderLimit([report()], preferences)?.percent).toBe(38);
  });

  it("is null with nothing to show", () => {
    expect(summarizeHeaderLimit([], DEFAULT_USAGE_PREFERENCES)).toBeNull();
  });
});
