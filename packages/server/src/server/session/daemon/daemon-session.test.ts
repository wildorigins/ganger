import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import pino from "pino";
import {
  DaemonSession,
  type DaemonRuntimeConfig,
  type DaemonSessionHost,
} from "./daemon-session.js";
import type { DaemonWebSocketRuntimeDiagnosticSnapshot } from "./diagnostics.js";
import type { ProviderAvailability } from "../../agent/agent-manager.js";
import type { SessionOutboundMessage } from "../../messages.js";
import type { DaemonConfigReloadResult } from "../../daemon-config-store.js";
import { createServer } from "node:http";
import { DaemonListener } from "../../daemon-listener.js";
import { DeviceAccessController } from "../../device-access-controller.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function makeHome(): string {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "daemon-session-test-")));
  tempDirs.push(home);
  return home;
}

function restoreEnv(name: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[name];
    return;
  }
  process.env[name] = value;
}

function makeSubsystem(overrides: {
  serverId?: string;
  daemonVersion?: string;
  daemonRuntimeConfig?: DaemonRuntimeConfig;
  listProviderAvailability?: () => Promise<ProviderAvailability[]>;
  getWebSocketRuntimeMetrics?: () => DaemonWebSocketRuntimeDiagnosticSnapshot | null;
  reloadConfig?: () => Promise<DaemonConfigReloadResult>;
}) {
  const emitted: SessionOutboundMessage[] = [];
  const restartIntents: Parameters<DaemonSessionHost["emitLifecycleIntent"]>[0][] = [];
  const host: DaemonSessionHost = {
    emit: (msg) => emitted.push(msg),
    emitLifecycleIntent: (intent) => restartIntents.push(intent),
  };
  const gangerHome = makeHome();
  const subsystem = new DaemonSession({
    host,
    clientId: "client-1",
    gangerHome,
    serverId: overrides.serverId,
    daemonVersion: overrides.daemonVersion,
    daemonRuntimeConfig: overrides.daemonRuntimeConfig,
    listAgents: () => [],
    listProjects: async () => [],
    listWorkspaces: async () => [],
    listProviderAvailability: overrides.listProviderAvailability ?? (async () => []),
    getWebSocketRuntimeMetrics: overrides.getWebSocketRuntimeMetrics,
    reloadConfig:
      overrides.reloadConfig ??
      (async () => ({
        appliedPaths: [],
        restartRequiredPaths: [],
        overrideControlledPaths: [],
      })),
    logger: pino({ level: "silent" }),
  });
  return { subsystem, emitted, gangerHome, restartIntents };
}

describe("DaemonSession", () => {
  test("config reload returns the daemon-owned classification", async () => {
    const { subsystem, emitted } = makeSubsystem({
      reloadConfig: async () => ({
        appliedPaths: ["daemon.browserTools.enabled"],
        restartRequiredPaths: ["daemon.listen"],
        overrideControlledPaths: ["daemon.listen"],
      }),
    });

    await subsystem.handleConfigReloadRequest({
      type: "daemon.config.reload.request",
      requestId: "reload-1",
    });

    expect(emitted).toEqual([
      {
        type: "daemon.config.reload.response",
        payload: {
          requestId: "reload-1",
          appliedPaths: ["daemon.browserTools.enabled"],
          restartRequiredPaths: ["daemon.listen"],
          overrideControlledPaths: ["daemon.listen"],
        },
      },
    ]);
  });

  test("config reload failures return a correlated RPC error", async () => {
    const { subsystem, emitted } = makeSubsystem({
      reloadConfig: async () => {
        throw new Error("Invalid config");
      },
    });

    await subsystem.handleConfigReloadRequest({
      type: "daemon.config.reload.request",
      requestId: "reload-2",
    });

    expect(emitted).toEqual([
      {
        type: "rpc_error",
        payload: {
          requestId: "reload-2",
          requestType: "daemon.config.reload.request",
          error: "Invalid config",
          code: "handler_error",
        },
      },
    ]);
  });
  test("status reports identity, runtime config, and providers with errors normalized to null", async () => {
    const { subsystem, emitted } = makeSubsystem({
      serverId: "srv-1",
      daemonVersion: "1.2.3",
      daemonRuntimeConfig: { listen: "127.0.0.1:6767" },
      listProviderAvailability: async () => [
        { provider: "claude", available: true, error: null },
        { provider: "codex", available: false, error: "boom" },
      ],
    });

    await subsystem.handleGetStatusRequest({ type: "daemon.get_status.request", requestId: "s-1" });

    expect(emitted).toEqual([
      {
        type: "daemon.get_status.response",
        payload: {
          requestId: "s-1",
          serverId: "srv-1",
          version: "1.2.3",
          pid: process.pid,
          nodePath: process.execPath,
          startedAt: null,
          listen: "127.0.0.1:6767",
          providers: [
            { provider: "claude", available: true, error: null },
            { provider: "codex", available: false, error: "boom" },
          ],
          terminalCleanupUnconfirmed: [],
        },
      },
    ]);
  });

  test("status falls back to null fields and an empty provider list when listing rejects", async () => {
    const { subsystem, emitted } = makeSubsystem({
      serverId: "srv-1",
      daemonVersion: "1.2.3",
      daemonRuntimeConfig: { listen: "127.0.0.1:6767" },
      listProviderAvailability: async () => {
        throw new Error("provider listing failed");
      },
    });

    await subsystem.handleGetStatusRequest({ type: "daemon.get_status.request", requestId: "s-2" });

    expect(emitted).toEqual([
      {
        type: "daemon.get_status.response",
        payload: {
          requestId: "s-2",
          serverId: "srv-1",
          version: "1.2.3",
          pid: process.pid,
          nodePath: process.execPath,
          startedAt: null,
          listen: null,
          providers: [],
          terminalCleanupUnconfirmed: [],
        },
      },
    ]);
  });

  test("pairing offer is empty while only this PC can connect", async () => {
    const { subsystem, emitted } = makeSubsystem({
      daemonRuntimeConfig: { listen: "127.0.0.1:6767" },
    });

    await subsystem.handleGetPairingOfferRequest({
      type: "daemon.get_pairing_offer.request",
      requestId: "p-1",
    });

    expect(emitted).toEqual([
      {
        type: "daemon.get_pairing_offer.response",
        payload: { requestId: "p-1", url: "", qr: null, available: false },
      },
    ]);
  });

  test("pairing offer points at this PC on the home network", async () => {
    const previousLanIp = process.env.GANGER_PRIMARY_LAN_IP;
    process.env.GANGER_PRIMARY_LAN_IP = "192.168.1.12";
    try {
      const { subsystem, emitted } = makeSubsystem({
        daemonRuntimeConfig: { listen: "0.0.0.0:6767" },
      });

      await subsystem.handleGetPairingOfferRequest({
        type: "daemon.get_pairing_offer.request",
        requestId: "p-2",
      });

      expect(emitted).toHaveLength(1);
      const message = emitted[0];
      if (message?.type !== "daemon.get_pairing_offer.response") {
        throw new Error("expected a pairing offer response");
      }
      expect(message.payload.available).toBe(true);
      expect(message.payload.url.startsWith("http://192.168.1.12:6767/#offer=")).toBe(true);
      const encoded = message.payload.url.slice(message.payload.url.indexOf("#offer=") + 7);
      const offer = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
      expect(offer).toMatchObject({ v: 3, endpoints: ["192.168.1.12:6767"] });
      expect(typeof message.payload.qr).toBe("string");
    } finally {
      if (previousLanIp === undefined) delete process.env.GANGER_PRIMARY_LAN_IP;
      else process.env.GANGER_PRIMARY_LAN_IP = previousLanIp;
    }
  });

  test("diagnostics includes a log tail and redacts connection secrets", async () => {
    const { subsystem, emitted, gangerHome } = makeSubsystem({
      serverId: "srv-1",
      daemonVersion: "1.2.3",
      daemonRuntimeConfig: { listen: "192.168.9.9:6767" },
    });
    writeFileSync(
      join(gangerHome, "daemon.log"),
      "first line\n192.168.9.9:6767 token=super-secret ganger://pairing-secret\n",
    );

    await subsystem.handleDiagnosticsRequest({ type: "diagnostics.request", requestId: "d-1" });

    expect(emitted).toHaveLength(1);
    const message = emitted[0];
    expect(message.type).toBe("diagnostics.response");
    if (message.type !== "diagnostics.response") {
      throw new Error("expected diagnostics response");
    }
    expect(message.payload.requestId).toBe("d-1");
    expect(message.payload.diagnostic).toContain("Daemon log tail");
    expect(message.payload.diagnostic).toContain("first line");
    expect(message.payload.diagnostic).not.toContain("192.168.9.9:6767");
    expect(message.payload.diagnostic).not.toContain("super-secret");
    expect(message.payload.diagnostic).not.toContain("pairing-secret");
  });

  test("diagnostics includes the PATH and shell visible to the daemon", async () => {
    const originalPath = process.env.PATH;
    const originalShell = process.env.SHELL;
    const originalComSpec = process.env.ComSpec;
    const originalCOMSPEC = process.env.COMSPEC;
    try {
      process.env.PATH = "/opt/ganger-test/bin:/usr/bin";
      process.env.SHELL = "/bin/ganger-test-shell";
      delete process.env.ComSpec;
      delete process.env.COMSPEC;

      const { subsystem, emitted } = makeSubsystem({});

      await subsystem.handleDiagnosticsRequest({ type: "diagnostics.request", requestId: "d-env" });

      expect(emitted).toHaveLength(1);
      const message = emitted[0];
      expect(message.type).toBe("diagnostics.response");
      if (message.type !== "diagnostics.response") {
        throw new Error("expected diagnostics response");
      }
      expect(message.payload.diagnostic).toContain("PATH: /opt/ganger-test/bin:/usr/bin");
      expect(message.payload.diagnostic).toContain("Shell: SHELL=/bin/ganger-test-shell");
    } finally {
      restoreEnv("PATH", originalPath);
      restoreEnv("SHELL", originalShell);
      restoreEnv("ComSpec", originalComSpec);
      restoreEnv("COMSPEC", originalCOMSPEC);
    }
  });

  test("diagnostics includes the last flushed websocket runtime metrics", async () => {
    const { subsystem, emitted } = makeSubsystem({
      getWebSocketRuntimeMetrics: () => ({
        collectedAt: "2026-01-02T03:04:05.000Z",
        windowMs: 30_000,
        uptimeSeconds: 12.345,
        memory: {
          rss: 1024 * 1024 * 64,
          heapTotal: 1024 * 1024 * 32,
          heapUsed: 1024 * 1024 * 12,
          external: 1024 * 1024 * 3,
          arrayBuffers: 1024 * 512,
        },
        final: false,
        sessions: {
          activeConnections: 2,
          externalSessionKeys: 3,
          reconnectGraceSessions: 1,
        },
        sockets: {
          activeSockets: 2,
          pendingConnections: 1,
        },
        counters: {
          connectedAwaitingHello: 1,
          helloResumed: 0,
          helloNew: 2,
          pendingDisconnected: 0,
          sessionDisconnectedWaitingReconnect: 0,
          sessionSocketDisconnectedAttached: 0,
          sessionCleanup: 0,
          validationFailed: 0,
          binaryBeforeHelloRejected: 0,
          pendingMessageRejectedBeforeHello: 0,
          missingConnectionForMessage: 0,
          unexpectedHelloOnActiveConnection: 0,
          secureSocketAttached: 0,
          originRejected: 0,
          hostRejected: 0,
        },
        inboundMessageTypesTop: [["session", 4]],
        inboundSessionRequestTypesTop: [["diagnostics.request", 2]],
        outboundMessageTypesTop: [["session_message", 5]],
        outboundSessionMessageTypesTop: [["diagnostics.response", 2]],
        outboundAgentStreamTypesTop: [["timeline:message", 3]],
        outboundAgentStreamAgentsTop: [["agent-1", 3]],
        outboundBinaryFrameTypesTop: [["binary", 1]],
        bufferedAmount: {
          p95: 128,
          max: 256,
        },
        eventLoopDelay: {
          p50Ms: 1,
          p99Ms: 4,
          maxMs: 7,
        },
        runtime: {
          inflightRequests: 1,
          peakInflightRequests: 3,
          terminalSubscriptionCount: 4,
          terminalDirectorySubscriptionCount: 5,
          checkoutDiffTargetCount: 6,
          checkoutDiffSubscriptionCount: 7,
          checkoutDiffWatcherCount: 8,
          checkoutDiffFallbackRefreshTargetCount: 9,
        },
        latency: [
          {
            type: "diagnostics.request",
            count: 2,
            minMs: 3,
            maxMs: 7,
            p50Ms: 4,
            totalMs: 11,
          },
        ],
        agents: {
          total: 10,
          byLifecycle: {
            idle: 8,
            running: 2,
          },
          withActiveForegroundTurn: 2,
          timelineStats: {
            totalItems: 42,
            maxItemsPerAgent: 12,
          },
        },
      }),
    });

    await subsystem.handleDiagnosticsRequest({ type: "diagnostics.request", requestId: "d-2" });

    expect(emitted).toHaveLength(1);
    const message = emitted[0];
    expect(message.type).toBe("diagnostics.response");
    if (message.type !== "diagnostics.response") {
      throw new Error("expected diagnostics response");
    }
    expect(message.payload.diagnostic).toContain("WebSocket runtime metrics");
    expect(message.payload.diagnostic).toContain("Collected at: 2026-01-02T03:04:05.000Z");
    expect(message.payload.diagnostic).toContain("Process uptime: 12s");
    expect(message.payload.diagnostic).toContain(
      "Process memory: rss=64.0 MiB, heap=12.0 MiB / 32.0 MiB",
    );
    expect(message.payload.diagnostic).toContain(
      "Sessions: active=2, externalKeys=3, reconnectGrace=1",
    );
    expect(message.payload.diagnostic).toContain(
      "Latency: diagnostics.request count=2 p50=4ms max=7ms total=11ms",
    );
    expect(message.payload.diagnostic).toContain("Inbound session requests: diagnostics.request=2");
    expect(message.payload.diagnostic).toContain(
      "Checkout diff: targets=6, subscriptions=7, watchers=8, fallbackRefreshTargets=9",
    );
    expect(message.payload.diagnostic).toContain("Agent lifecycle: idle=8, running=2");
  });

  test("reports and changes who can reach the daemon, and saves the address", async () => {
    const listener = new DaemonListener(createServer());
    const bound = await listener.listen({ type: "tcp", host: "127.0.0.1", port: 0 });
    if (bound.type !== "tcp") throw new Error("expected tcp");
    const saved: string[] = [];
    const runtime: DaemonRuntimeConfig = { listen: `127.0.0.1:${bound.port}` };
    runtime.deviceAccess = new DeviceAccessController({
      listener,
      persistListen: async (listen) => {
        saved.push(listen);
      },
      listenOverridden: false,
      findVpnAddresses: () => [],
      onListenChanged: (listen) => {
        runtime.listen = listen;
      },
    });
    const { subsystem, emitted } = makeSubsystem({ daemonRuntimeConfig: runtime });
    try {
      await subsystem.handleGetDeviceAccessRequest({
        type: "daemon.network.get_device_access.request",
        requestId: "get-1",
      });
      await subsystem.handleSetDeviceAccessRequest({
        type: "daemon.network.set_device_access.request",
        requestId: "set-1",
        mode: "home_network",
      });
      await subsystem.handleSetDeviceAccessRequest({
        type: "daemon.network.set_device_access.request",
        requestId: "set-2",
        mode: "vpn",
        vpnAddress: "not an address",
      });

      expect(emitted[0]).toMatchObject({
        type: "daemon.network.get_device_access.response",
        payload: { requestId: "get-1", access: { mode: "this_pc", endpoints: [] } },
      });
      expect(emitted[1]).toMatchObject({
        type: "daemon.network.set_device_access.response",
        payload: {
          requestId: "set-1",
          access: { mode: "home_network", listen: `0.0.0.0:${bound.port}` },
          error: null,
        },
      });
      expect(emitted[2]).toMatchObject({
        type: "daemon.network.set_device_access.response",
        payload: { requestId: "set-2", access: { mode: "home_network" } },
      });
      expect((emitted[2] as { payload: { error: string | null } }).payload.error).toContain("VPN");
      expect(saved).toEqual([`0.0.0.0:${bound.port}`]);
      expect(runtime.listen).toBe(`0.0.0.0:${bound.port}`);
    } finally {
      await listener.close();
    }
  });

  test("a host without the switch answers with an error", async () => {
    const { subsystem, emitted } = makeSubsystem({ daemonRuntimeConfig: { listen: null } });
    await subsystem.handleSetDeviceAccessRequest({
      type: "daemon.network.set_device_access.request",
      requestId: "set-1",
      mode: "home_network",
    });
    expect(emitted).toEqual([
      expect.objectContaining({
        type: "rpc_error",
        payload: expect.objectContaining({ requestId: "set-1" }),
      }),
    ]);
  });
});
