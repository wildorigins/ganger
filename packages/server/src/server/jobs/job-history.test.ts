import { describe, expect, test } from "vitest";
import type { AgentSnapshotPayload } from "@ganger/protocol/messages";
import {
  buildJobHistory,
  isLimitError,
  liveOutcome,
  readTimeline,
  searchJob,
  settleOutcome,
} from "./job-history.js";
import { emptyJobRecord, type JobRecord } from "./job-records.js";

function agent(overrides: Partial<AgentSnapshotPayload> = {}): AgentSnapshotPayload {
  return {
    id: "a1",
    provider: "claude",
    cwd: "/projects/storefront",
    workspaceId: "w1",
    model: "sonnet",
    createdAt: "2026-11-10T09:00:00.000Z",
    updatedAt: "2026-11-10T10:00:00.000Z",
    lastUserMessageAt: null,
    status: "idle",
    capabilities: {} as AgentSnapshotPayload["capabilities"],
    currentModeId: null,
    availableModes: [],
    pendingPermissions: [],
    persistence: null,
    title: "Lazy-load product images",
    labels: {},
    ...overrides,
  };
}

function record(overrides: Partial<JobRecord> = {}): JobRecord {
  return { ...emptyJobRecord("a1"), ...overrides };
}

describe("readTimeline", () => {
  test("keeps the chat and the files the agent edited, not Ganger's own notes", () => {
    const result = readTimeline([
      { type: "user_message", text: "Make product images lazy" },
      { type: "assistant_message", text: "Done, see ProductCard." },
      { type: "user_message", text: "<ganger-system>\nChecks failed\n</ganger-system>" },
      {
        type: "tool_call",
        callId: "c1",
        name: "Edit",
        status: "completed",
        error: null,
        detail: { type: "edit", filePath: "src/ProductCard.tsx" },
      },
      {
        type: "tool_call",
        callId: "c2",
        name: "Write",
        status: "failed",
        error: "nope",
        detail: { type: "write", filePath: "src/broken.ts" },
      },
    ]);
    expect(result.chat).toEqual([
      { role: "user", text: "Make product images lazy" },
      { role: "assistant", text: "Done, see ProductCard." },
    ]);
    expect(result.files).toEqual(["src/ProductCard.tsx"]);
  });
});

describe("settleOutcome", () => {
  test("a merge wins, and review notes make it merged after changes", () => {
    expect(settleOutcome({ record: record({ userMessages: 1 }), merged: true })).toBe("merged");
    expect(settleOutcome({ record: record({ userMessages: 3 }), merged: true })).toBe(
      "merged_after_changes",
    );
  });

  test("work that never merged is not kept, or thrown away when there was none", () => {
    const changed = record({ changes: { added: 41, removed: 20 }, lastTurn: "completed" });
    expect(settleOutcome({ record: changed, merged: false })).toBe("not_kept");
    const nothing = record({ changes: { added: 0, removed: 0 }, lastTurn: "completed" });
    expect(settleOutcome({ record: nothing, merged: false })).toBe("thrown_away");
  });

  test("a failed last turn is stopped, at the limit when the error says so", () => {
    expect(
      settleOutcome({
        record: record({ lastTurn: "failed", lastError: "You have reached your usage limit" }),
        merged: false,
      }),
    ).toBe("stopped_at_limit");
    expect(
      settleOutcome({
        record: record({ lastTurn: "failed", lastError: "spawn ENOENT" }),
        merged: false,
      }),
    ).toBe("stopped");
    expect(settleOutcome({ record: record({ lastTurn: "canceled" }), merged: false })).toBe(
      "stopped",
    );
  });

  test("a job in the project's own folder has no branch to merge, so it is finished", () => {
    expect(settleOutcome({ record: record({ lastTurn: "completed" }), merged: null })).toBe(
      "finished",
    );
  });
});

describe("isLimitError", () => {
  test("recognises usage and rate limits", () => {
    expect(isLimitError("Claude usage limit reached. Resets at 3pm")).toBe(true);
    expect(isLimitError("429 Too Many Requests")).toBe(true);
    expect(isLimitError("Command failed: npm test")).toBe(false);
  });
});

describe("liveOutcome", () => {
  test("places an open job like the Board does", () => {
    expect(liveOutcome(agent({ status: "running" }), null)).toBe("working");
    expect(liveOutcome(agent({ attentionReason: "permission" }), null)).toBe("needs_you");
    expect(liveOutcome(agent({ status: "error", lastError: "boom" }), null)).toBe("needs_you");
    expect(liveOutcome(agent({ status: "error", lastError: "usage limit reached" }), null)).toBe(
      "stopped_at_limit",
    );
    expect(liveOutcome(agent(), null)).toBe("review");
  });
});

describe("searchJob", () => {
  const withChat = record({
    chat: [
      { role: "user", text: "The login test fails on CI about one run in five" },
      { role: "assistant", text: "It races the session cookie. I added a wait." },
    ],
    files: ["e2e/login.spec.ts", "src/auth/session.ts"],
  });

  test("finds words in the title, in any order", () => {
    expect(
      searchJob("flaky login", {
        title: "Fix the flaky login test",
        projectName: "storefront",
        record: null,
      }),
    ).toEqual({ matchedIn: ["title"], snippet: null });
  });

  test("finds words in the chat and returns the text around them", () => {
    const match = searchJob("session cookie", {
      title: "Fix it",
      projectName: null,
      record: withChat,
    });
    expect(match?.matchedIn).toEqual(["chat"]);
    expect(match?.snippet).toContain("races the session cookie");
  });

  test("finds a changed file by part of its path", () => {
    const match = searchJob("login.spec", { title: "Fix it", projectName: null, record: withChat });
    expect(match).toEqual({ matchedIn: ["changes"], snippet: "e2e/login.spec.ts" });
    const fileOnly = searchJob("auth/session.ts", {
      title: "Fix it",
      projectName: null,
      record: withChat,
    });
    expect(fileOnly).toEqual({ matchedIn: ["changes"], snippet: "src/auth/session.ts" });
  });

  test("does not join words from different places", () => {
    expect(
      searchJob("Fix login.spec", { title: "Fix it", projectName: null, record: withChat }),
    ).toBeNull();
  });
});

describe("buildJobHistory", () => {
  test("lists jobs newest first, leaves out planners and reviewers, filters and searches", () => {
    const agents = [
      agent({ id: "old", title: "Update dependencies", archivedAt: "2026-11-09T10:00:00.000Z" }),
      agent({ id: "new", title: "Fix broken links", archivedAt: "2026-11-12T10:00:00.000Z" }),
      agent({ id: "open", title: "Add a cookie banner", status: "running" }),
      agent({ id: "plan", title: "Planning", labels: { "ganger-planner": "1" } }),
      agent({ id: "chat", title: "A question", labels: { "ganger.chat": "1" } }),
      agent({ id: "review", title: "Review", labels: { "ganger-reviewer": "1" } }),
    ];
    const records = new Map<string, JobRecord>([
      ["old", record({ agentId: "old", outcome: "merged", tokens: 71_000 })],
      ["new", record({ agentId: "new", outcome: "not_kept", changes: { added: 17, removed: 17 } })],
    ]);
    const all = buildJobHistory({ agents, records, projectNameFor: () => "storefront" });
    expect(all.map((job) => job.agentId)).toEqual(["new", "open", "old"]);
    expect(all[0]).toMatchObject({
      outcome: "not_kept",
      changes: { added: 17, removed: 17 },
      tokens: null,
      archived: true,
      projectName: "storefront",
    });
    expect(all.find((job) => job.agentId === "old")?.tokens).toBe(71_000);
    expect(all.find((job) => job.agentId === "open")?.outcome).toBe("working");

    const merged = buildJobHistory({
      agents,
      records,
      projectNameFor: () => null,
      outcome: "merged",
    });
    expect(merged.map((job) => job.agentId)).toEqual(["old"]);

    const searched = buildJobHistory({
      agents,
      records,
      projectNameFor: () => null,
      query: "cookie",
    });
    expect(searched.map((job) => job.agentId)).toEqual(["open"]);
    expect(searched[0]?.matchedIn).toEqual(["title"]);
  });

  test("says which attempt a job is while it is one of two", () => {
    const attempt = (letter: string) => ({
      "ganger-attempt-group": "flaky-login",
      "ganger-attempt": letter,
    });
    const jobs = buildJobHistory({
      agents: [
        agent({ id: "a", labels: attempt("A") }),
        agent({ id: "b", labels: attempt("B") }),
        agent({ id: "plain" }),
      ],
      records: new Map(),
      projectNameFor: () => null,
    });
    expect(Object.fromEntries(jobs.map((job) => [job.agentId, job.attempt]))).toEqual({
      a: "A",
      b: "B",
      plain: null,
    });
  });
});
