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

async function createUsageService() {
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
  const discoverUsage = vi.fn(async () => [{ key: "one", input: {} }]);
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
      pluginId === "claude-usage-source" ? [{ id: "claude", label: "Claude" }] : [],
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
  const service = new PluginService(pino({ level: "silent" }), store, "0.4.0", {
    runtime,
    builtinPlugins: new BuiltinPluginLoader(home, ["claude-usage-source"]),
  });
  await service.start();
  return { service, store, discoverUsage, fetchUsage };
}

test("built-in usage sources are never contacted while usage is off", async () => {
  const { service, store, discoverUsage, fetchUsage } = await createUsageService();
  expect(store.get().usage?.enabled).not.toBe(true);

  expect(await service.listUsageReports({ forceRefresh: true })).toEqual([]);
  expect((await service.listLegacyUsage()).providers).toEqual([]);
  expect(discoverUsage).not.toHaveBeenCalled();
  expect(fetchUsage).not.toHaveBeenCalled();
});

test("turning usage on lets the sources report", async () => {
  const { service, store, discoverUsage, fetchUsage } = await createUsageService();
  await store.patch({ usage: { enabled: true } });

  await service.listUsageReports();
  expect(discoverUsage).toHaveBeenCalled();
  expect(fetchUsage).toHaveBeenCalled();

  await store.patch({ usage: { enabled: false } });
  discoverUsage.mockClear();
  fetchUsage.mockClear();
  expect(await service.listUsageReports({ forceRefresh: true })).toEqual([]);
  expect(discoverUsage).not.toHaveBeenCalled();
  expect(fetchUsage).not.toHaveBeenCalled();
});
