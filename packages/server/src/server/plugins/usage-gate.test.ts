import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import pino from "pino";
import { afterEach, expect, test, vi } from "vitest";
import { DaemonConfigStore } from "../daemon-config-store.js";
import { BuiltinPluginLoader } from "./builtin/index.js";
import { PluginService } from "./index.js";

type TestRuntime = NonNullable<ConstructorParameters<typeof PluginService>[3]["runtime"]>;

const homes: string[] = [];

afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => rm(home, { recursive: true, force: true })));
});

const SOURCES: Record<string, { id: string; label: string }> = {
  "claude-usage-source": { id: "claude", label: "Claude" },
  "kimi-usage-source": { id: "kimi", label: "Kimi" },
  "someone-elses-source": { id: "elsewhere", label: "Elsewhere" },
};

async function createUsageService(options: { installed?: string[]; turnedOff?: string[] } = {}) {
  const home = await mkdtemp(path.join(tmpdir(), "ganger-usage-gate-"));
  homes.push(home);
  const store = new DaemonConfigStore(home, {
    mcp: { injectIntoAgents: true },
    browserTools: { enabled: false },
    providers: {},
    metadataGeneration: { providers: [] },
    autoArchiveAfterMerge: false,
    enableTerminalAgentHooks: false,
    appendSystemPrompt: "",
  });
  const discoverUsage = vi.fn(async (_pluginId: string, sourceId: string) => [
    { key: `${sourceId}-login`, input: {} },
  ]);
  const fetchUsage = vi.fn(async () => ({ status: "available", windows: [] }));
  const runtime = {
    catalog: () => [],
    invoke: async () => undefined,
    startSubscription: () => {
      throw new Error("No subscriptions in this test");
    },
    getLogs: () => [],
    clearLogs: () => {},
    getUsageSourceRegistrations: (pluginId: string) =>
      SOURCES[pluginId] ? [SOURCES[pluginId]] : [],
    fetchUsage,
    discoverUsage,
    connectProvider: async () => {
      throw new Error("No providers in this test");
    },
    startPlugin: async () => {},
    startBuiltinPlugin: async () => {},
    stopPluginById: async () => true,
    stopAll: async () => {},
    subscribe: () => () => {},
    bindGangerSessionHost: () => {},
  } as unknown as TestRuntime;
  const installedProviders = vi.fn(async () => options.installed ?? ["claude"]);
  const service = new PluginService(pino({ level: "silent" }), store, "0.4.0", {
    runtime,
    builtinPlugins: new BuiltinPluginLoader(home, Object.keys(SOURCES)),
    usageGate: {
      installedProviders,
      isTurnedOff: (host) => (options.turnedOff ?? []).includes(host),
    },
  });
  await service.start();
  const contacted = () => new Set(discoverUsage.mock.calls.map(([, sourceId]) => sourceId));
  return { service, fetchUsage, installedProviders, contacted };
}

test("plan limits report without being turned on", async () => {
  const { service, fetchUsage } = await createUsageService();

  const reports = await service.listUsageReports({ forceRefresh: true });
  expect(reports.map((report) => report.sourceId).sort()).toEqual(["claude", "elsewhere", "kimi"]);
  expect(fetchUsage).toHaveBeenCalled();
  expect((await service.listLegacyUsage()).providers).toHaveLength(3);
});

test("a source only runs while its agent is installed", async () => {
  const { service, contacted } = await createUsageService({ installed: ["codex"] });

  const reports = await service.listUsageReports({ forceRefresh: true });
  expect(contacted().has("claude")).toBe(false);
  expect(reports.some((report) => report.sourceId === "claude")).toBe(false);
});

test("a source whose address is turned off on the network list never runs", async () => {
  const { service, contacted, fetchUsage } = await createUsageService({
    installed: ["claude"],
    turnedOff: ["api.anthropic.com", "api.kimi.com"],
  });

  const reports = await service.listUsageReports({ forceRefresh: true });
  expect(contacted()).toEqual(new Set(["elsewhere"]));
  expect(reports.map((report) => report.sourceId)).toEqual(["elsewhere"]);
  expect(fetchUsage).toHaveBeenCalledTimes(1);
});

test("the installed agents are looked up once a minute, not on every refresh", async () => {
  const { service, installedProviders } = await createUsageService();

  await service.listUsageReports({ forceRefresh: true });
  await service.listUsageReports({ forceRefresh: true });
  expect(installedProviders).toHaveBeenCalledTimes(1);
});

test("the network list names plan limit addresses of tools Ganger does not run", async () => {
  const { service } = await createUsageService();
  expect(service.usageHosts()).toEqual([]);

  await service.listUsageReports();
  // Claude's address is on the list already, for Claude Code itself.
  expect(service.usageHosts()).toEqual([{ host: "api.kimi.com", reason: "Kimi plan limits" }]);
});
