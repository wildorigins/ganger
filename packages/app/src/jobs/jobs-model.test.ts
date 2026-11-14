import { describe, expect, it } from "vitest";
import {
  formatAgent,
  formatChanges,
  formatFinished,
  formatTokens,
  mergeHostJobs,
} from "@/jobs/jobs-model";

const now = new Date(2026, 10, 9, 10, 20);

describe("formatFinished", () => {
  it("reads like the board: hours today, then yesterday, then the weekday", () => {
    expect(formatFinished(new Date(2026, 10, 9, 9, 15).toISOString(), now, "en-GB")).toEqual({
      key: "jobs.finished.hours",
      values: { count: 1 },
    });
    expect(formatFinished(new Date(2026, 10, 9, 10, 5).toISOString(), now, "en-GB")).toEqual({
      key: "jobs.finished.minutes",
      values: { count: 15 },
    });
    expect(formatFinished(new Date(2026, 10, 8, 23, 50).toISOString(), now, "en-GB")).toEqual({
      key: "jobs.finished.yesterday",
    });
    expect(formatFinished(new Date(2026, 10, 6, 12, 0).toISOString(), now, "en-GB")).toEqual({
      key: "jobs.finished.date",
      values: { date: "Fri" },
    });
    expect(formatFinished(new Date(2026, 9, 1, 12, 0).toISOString(), now, "en-GB")).toEqual({
      key: "jobs.finished.date",
      values: { date: "1 Oct" },
    });
  });
});

describe("formatTokens", () => {
  it("shortens counts and calls a model on this PC free", () => {
    expect(formatTokens({ provider: "claude", tokens: 71_400 })).toEqual({
      key: "jobs.tokens.thousands",
      values: { count: 71 },
    });
    expect(formatTokens({ provider: "codex", tokens: 1_250_000 })).toEqual({
      key: "jobs.tokens.millions",
      values: { count: 1.3 },
    });
    expect(formatTokens({ provider: "ollama", tokens: 90_000 })).toEqual({
      key: "jobs.tokens.free",
    });
    expect(formatTokens({ provider: "claude", tokens: null })).toBeNull();
  });
});

describe("formatChanges and formatAgent", () => {
  it("writes changes with a true minus sign", () => {
    expect(formatChanges({ added: 204, removed: 198 })).toBe("+204 −198");
    expect(formatChanges(null)).toBeNull();
  });

  it("adds the model, without its size, only for a model on this PC", () => {
    expect(formatAgent({ provider: "ollama", model: "gpt-oss:20b" }, "Ollama")).toBe(
      "Ollama · gpt-oss",
    );
    expect(formatAgent({ provider: "claude", model: "opus" }, "Claude")).toBe("Claude Code");
    expect(formatAgent({ provider: "codex", model: "gpt-5" }, "Codex")).toBe("Codex");
    expect(formatAgent({ provider: "ollama", model: "gpt-oss:20b" }, "ollama")).toBe(
      "Ollama · gpt-oss",
    );
  });
});

describe("mergeHostJobs", () => {
  it("puts jobs from every host together, newest first", () => {
    const job = (agentId: string, finishedAt: string) => ({
      agentId,
      title: agentId,
      provider: "claude",
      model: null,
      projectName: null,
      cwd: "/",
      createdAt: finishedAt,
      finishedAt,
      archived: true,
      outcome: "merged" as const,
      changes: null,
      tokens: null,
      matchedIn: [],
      snippet: null,
    });
    const merged = mergeHostJobs([
      { serverId: "a", jobs: [job("old", "2026-11-01T00:00:00Z")] },
      { serverId: "b", jobs: [job("new", "2026-11-05T00:00:00Z")] },
    ]);
    expect(merged.map((entry) => `${entry.serverId}:${entry.agentId}`)).toEqual(["b:new", "a:old"]);
  });
});
