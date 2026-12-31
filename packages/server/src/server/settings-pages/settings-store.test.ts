import { describe, expect, it } from "vitest";
import {
  DEFAULT_CLEANUP_SETTINGS,
  DEFAULT_JOB_DEFAULTS_SETTINGS,
} from "@ganger/protocol/settings-pages";
import { DEFAULT_SHARING_SETTINGS } from "@ganger/protocol/share";
import {
  createSettingsPagesStore,
  readSettingsPages,
  type SettingsOwner,
} from "./settings-store.js";

function memoryOwner(initial: ReturnType<SettingsOwner["persistedDaemonSettings"]> = {}) {
  let stored = { ...initial };
  const owner: SettingsOwner = {
    persistedDaemonSettings: () => stored,
    persistAppliedDaemonSettings: async (patch) => {
      stored = { ...stored, ...patch };
    },
  };
  return { owner, stored: () => stored };
}

const github = {
  name: "github",
  description: "Read issues and pull requests in your repos",
  enabled: true,
  roles: ["planner" as const, "worker" as const],
  transport: { type: "stdio" as const, command: "github-mcp", args: [], env: {} },
};

describe("settings pages store", () => {
  it("reads the built-in defaults when nothing is saved", () => {
    expect(readSettingsPages({})).toEqual({
      jobDefaults: DEFAULT_JOB_DEFAULTS_SETTINGS,
      mcpServers: [],
      cleanup: DEFAULT_CLEANUP_SETTINGS,
      claudeMcp: { useClaudeServers: true, shareOwnServers: false },
      sharing: DEFAULT_SHARING_SETTINGS,
    });
  });

  it("keeps saved levels over the defaults and fills in the rest", () => {
    const state = readSettingsPages({
      jobDefaults: { permissions: { run: "allowed" }, limits: { minutes: 90 } },
    });
    expect(state.jobDefaults.permissions).toEqual({
      ...DEFAULT_JOB_DEFAULTS_SETTINGS.permissions,
      run: "allowed",
    });
    expect(state.jobDefaults.limits).toEqual({ minutes: 90, tokens: 500_000 });
  });

  it("saves job defaults whole under daemon.jobDefaults", async () => {
    const memory = memoryOwner();
    const store = createSettingsPagesStore(memory.owner);
    await store.set({ jobDefaults: { permissions: { push: "ask" }, fallbackProvider: "codex" } });
    expect(memory.stored().jobDefaults).toEqual({
      ...DEFAULT_JOB_DEFAULTS_SETTINGS,
      permissions: { ...DEFAULT_JOB_DEFAULTS_SETTINGS.permissions, push: "ask" },
      fallbackProvider: "codex",
    });
  });

  it("refuses a second server with the same name, and the name ganger", async () => {
    const store = createSettingsPagesStore(memoryOwner().owner);
    await expect(store.set({ mcpServers: [github, { ...github }] })).rejects.toThrow(
      "already a server called github",
    );
    await expect(store.set({ mcpServers: [{ ...github, name: "Ganger" }] })).rejects.toThrow(
      "Ganger's own server",
    );
  });

  it("tells listeners after a change is saved", async () => {
    const store = createSettingsPagesStore(memoryOwner().owner);
    const seen: number[] = [];
    store.onChange((state) => seen.push(state.mcpServers.length));
    await store.set({ mcpServers: [github] });
    await store.set({});
    expect(seen).toEqual([1]);
  });

  it("drops a hand-edited server that no longer reads", () => {
    const state = readSettingsPages({
      mcpServers: [github, { ...github, name: "bad name!" }] as never,
    });
    expect(state.mcpServers.map((server) => server.name)).toEqual(["github"]);
  });
});
