import { describe, expect, it } from "vitest";
import type { EgressStatePayload } from "@ganger/protocol/messages";
import { groupBlocked, joinNames, shortHostName, summarizeEgress } from "./egress-view";

function egress(overrides: Partial<EgressStatePayload> = {}): EgressStatePayload {
  return {
    enforcement: { enforced: true, reason: null },
    allowed: [
      {
        host: "api.anthropic.com",
        enabled: true,
        source: "default",
        reason: "Claude Code",
        today: 9,
      },
      {
        host: "console.anthropic.com",
        enabled: true,
        source: "default",
        reason: "Claude Code",
        today: 1,
      },
      { host: "api.openai.com", enabled: true, source: "default", reason: "Codex", today: 3 },
      {
        host: "github.com",
        enabled: true,
        source: "default",
        reason: "Pushing branches",
        today: 2,
      },
      { host: "registry.npmjs.org", enabled: false, source: "default", reason: "npm", today: 50 },
    ],
    blocked: [],
    today: { allowed: 15, blocked: 3 },
    ...overrides,
  };
}

describe("summarizeEgress", () => {
  it("says locked down only when the system enforces the list", () => {
    expect(summarizeEgress(egress())).toEqual({
      kind: "locked",
      allowedHosts: ["Claude", "OpenAI", "GitHub"],
      blockedToday: 3,
    });
    expect(
      summarizeEgress(egress({ enforcement: { enforced: false, reason: "No bwrap." } })),
    ).toEqual({ kind: "listed", reason: "No bwrap.", blockedToday: 3 });
  });
});

describe("groupBlocked", () => {
  it("gives one row per host with its latest refusal", () => {
    expect(
      groupBlocked([
        {
          host: "a.example",
          at: "2026-11-13T10:05:00Z",
          agentId: "x",
          agentTitle: "Move to Node 22",
        },
        { host: "b.example", at: "2026-11-13T10:04:00Z", agentId: "terminal", agentTitle: null },
        { host: "a.example", at: "2026-11-13T10:01:00Z", agentId: "y", agentTitle: "Other" },
      ]),
    ).toEqual([
      {
        host: "a.example",
        count: 2,
        lastAt: "2026-11-13T10:05:00Z",
        agentTitle: "Move to Node 22",
        fromTerminal: false,
      },
      {
        host: "b.example",
        count: 1,
        lastAt: "2026-11-13T10:04:00Z",
        agentTitle: null,
        fromTerminal: true,
      },
    ]);
  });
});

describe("shortHostName", () => {
  it("names well-known services and keeps addresses", () => {
    expect(shortHostName("api.anthropic.com")).toBe("Claude");
    expect(shortHostName("registry.npmjs.org")).toBe("npm");
    expect(shortHostName("*.example-analytics.io")).toBe("Example-analytics");
    expect(shortHostName("127.0.0.1")).toBe("127.0.0.1");
  });
});

describe("joinNames", () => {
  const more = (count: number) => `${count} more`;
  it("names up to three, then says how many more", () => {
    expect(joinNames(["Claude", "OpenAI", "GitHub"], "en", more)).toBe(
      "Claude, OpenAI, and GitHub",
    );
    expect(joinNames(["Claude", "GitHub"], "en-GB", more)).toBe("Claude and GitHub");
    expect(joinNames(["A", "B", "C", "D", "E"], "en-GB", more)).toBe("A, B, C and 2 more");
  });
});
