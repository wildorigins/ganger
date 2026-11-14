import { describe, expect, it } from "vitest";
import {
  countRunningJobs,
  isCheckingAgents,
  isFirstJobListPending,
  startupFailure,
} from "./startup-state";

function agent(input: {
  status?: string;
  phase?: string;
  archivedAt?: Date | null;
  background?: boolean;
}) {
  return {
    status: input.status ?? "idle",
    turn: { phase: input.phase ?? "closed" },
    archivedAt: input.archivedAt ?? null,
    background: input.background ?? false,
  };
}

describe("countRunningJobs", () => {
  it("counts the jobs the board shows as working, across hosts", () => {
    const sessions = {
      local: {
        agents: new Map([
          ["a", agent({ status: "running" })],
          ["b", agent({ phase: "open" })],
          ["c", agent({ status: "idle" })],
          ["d", agent({ status: "running", archivedAt: new Date() })],
          ["e", agent({ status: "running", background: true })],
        ]),
      },
      remote: { agents: new Map([["f", agent({ status: "running" })]]) },
      gone: undefined,
    };
    expect(countRunningJobs(sessions)).toBe(3);
  });
});

describe("isCheckingAgents", () => {
  it("is checking while the built-in daemon starts", () => {
    expect(
      isCheckingAgents({
        startupBlocker: { kind: "managed-daemon-starting" },
        hostCount: 0,
        anyOnlineHostServerId: null,
      }),
    ).toBe(true);
  });

  it("is checking while saved hosts are tried and none has answered", () => {
    const input = { startupBlocker: { kind: "none" as const }, hostCount: 2 };
    expect(isCheckingAgents({ ...input, anyOnlineHostServerId: null })).toBe(true);
    expect(isCheckingAgents({ ...input, anyOnlineHostServerId: "local" })).toBe(false);
    expect(isCheckingAgents({ ...input, hostCount: 0, anyOnlineHostServerId: null })).toBe(false);
  });

  it("stops checking once start-up has failed", () => {
    expect(
      isCheckingAgents({
        startupBlocker: { kind: "managed-daemon-error", message: "boom" },
        hostCount: 1,
        anyOnlineHostServerId: null,
      }),
    ).toBe(false);
    expect(startupFailure({ kind: "managed-daemon-error", message: "boom" })).toBe("service");
    expect(startupFailure({ kind: "none" })).toBeNull();
  });
});

describe("isFirstJobListPending", () => {
  it("waits only for hosts that answered", () => {
    expect(
      isFirstJobListPending([
        { connectionStatus: "online", agentDirectoryStatus: "initial_loading" },
      ]),
    ).toBe(true);
    expect(
      isFirstJobListPending([
        { connectionStatus: "connecting", agentDirectoryStatus: "initial_loading" },
        { connectionStatus: "online", agentDirectoryStatus: "ready" },
        null,
      ]),
    ).toBe(false);
  });
});
