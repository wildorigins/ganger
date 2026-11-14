import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sent: Array<{ title: string; silent?: boolean }> = [];
let config: Record<string, unknown> = {};
let agent: Record<string, unknown> | undefined;

vi.mock("@/utils/os-notifications", () => ({
  sendOsNotification: vi.fn(async (payload: { title: string; silent?: boolean }) => {
    sent.push(payload);
    return true;
  }),
}));
vi.mock("@/runtime/host-runtime", () => ({
  getHostRuntimeStore: () => ({
    getClient: () => ({ getDaemonConfig: async () => ({ config: { notifications: config } }) }),
  }),
}));
vi.mock("@/stores/session-store", () => ({
  useSessionStore: {
    getState: () => ({
      sessions: {
        srv: {
          agents: new Map(agent ? [["agent", agent]] : []),
          workspaces: new Map(),
        },
      },
    }),
  },
}));
vi.mock("@/i18n/i18next", () => ({
  i18n: { t: (key: string, values?: Record<string, unknown>) => `${key}:${values?.job ?? ""}` },
}));

const { forgetNotificationSettings, notifyJob } = await import("./center");

const ready = {
  event: "ready" as const,
  serverId: "srv",
  agentId: "agent",
  workspaceId: null,
  jobTitle: "Basket rounding",
  projectName: null,
  preview: null,
  permission: null,
  canMerge: false,
};

describe("notifyJob", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    sent.length = 0;
    config = {};
    agent = { requiresAttention: true, pendingPermissions: [] };
    forgetNotificationSettings();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows the notification, silent unless sound is on", async () => {
    vi.setSystemTime(new Date("2026-11-11T12:00:00"));
    await notifyJob(ready);
    expect(sent).toEqual([
      expect.objectContaining({ title: "notify.readyToReview:Basket rounding", silent: true }),
    ]);
  });

  it("stays quiet for an event the user turned off", async () => {
    vi.setSystemTime(new Date("2026-11-11T12:00:00"));
    config = { jobReadyToReview: false };
    await notifyJob(ready);
    expect(sent).toEqual([]);
  });

  it("holds a notification through quiet hours and shows it when they end", async () => {
    vi.setSystemTime(new Date("2026-11-11T22:00:00"));
    config = { playSound: true, quietHours: { enabled: true, from: "18:00", to: "09:00" } };
    await notifyJob(ready);
    await notifyJob(ready);
    expect(sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(11 * 60 * 60 * 1000);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.silent).toBe(false);
  });

  it("drops a held notification the job no longer needs", async () => {
    vi.setSystemTime(new Date("2026-11-11T22:00:00"));
    config = { quietHours: { enabled: true, from: "18:00", to: "09:00" } };
    await notifyJob(ready);
    agent = { requiresAttention: false, pendingPermissions: [] };
    await vi.advanceTimersByTimeAsync(11 * 60 * 60 * 1000);
    expect(sent).toEqual([]);
  });
});
