import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import os from "node:os";
import path from "node:path";

import { setAgentLaunchWrapper } from "../../utils/spawn.js";
import type { DaemonListener } from "../daemon-listener.js";
import { EgressActivity, type BlockedRequest } from "./activity.js";
import {
  defaultAllowedHosts,
  hostMatches,
  isHostAllowed,
  normalizeHostPattern,
  resolveAllowList,
  setHostEnabled,
  type AllowListSettings,
  type AllowedHostEntry,
  type DefaultHost,
} from "./allow-list.js";
import { NetworkAsks, type NetworkAnswer } from "./network-asks.js";
import { TrustedMcpHosts, type OwnMcpHosts } from "../claude-mcp/trusted-hosts.js";
import { startEgressProxy, type EgressProxy } from "./proxy.js";
import {
  buildAgentLaunch,
  detectSandbox,
  writeAgentNetworkRuntime,
  buildMcpServerLaunch,
  moveClaudeConfigIntoClaudeFolder,
  planSandboxFilesystem,
  copySystemSshConfig,
  writeSandboxEntry,
  writeSandboxLauncher,
  writeSshHelper,
  type AgentNetworkRuntime,
  type SandboxStatus,
} from "./sandbox.js";

export interface AgentConnectionAddress {
  label: string;
  baseUrl: string;
}

export interface EgressState {
  enforcement: {
    /** True only when agents run in a sandbox whose one way out is the proxy. */
    enforced: boolean;
    /** Why blocking is off on this system, when it is. */
    reason: string | null;
    /** Agents the user has that run outside the sandbox. */
    uncovered: string[];
  };
  allowed: Array<AllowedHostEntry & { today: number }>;
  blocked: Array<BlockedRequest & { agentTitle: string | null }>;
  today: { allowed: number; blocked: number };
}

interface LoggerLike {
  info(obj: object, msg?: string): void;
  warn(obj: object, msg?: string): void;
}

export interface AgentNetworkControllerOptions {
  gangerHome: string;
  readSettings: () => AllowListSettings;
  saveSettings: (settings: { allow: string[]; off: string[] }) => Promise<void>;
  /** Providers the user has set up, such as `claude` and `codex`. */
  listProviders: () => Promise<string[]>;
  listConnections: () => AgentConnectionAddress[];
  /** Plan limit addresses for tools Ganger does not run itself, while they are signed in. */
  listUsageHosts?: () => Array<{ host: string; reason: string }>;
  /** The user's own Claude Code servers' addresses; null when they can't be read right now, `unused` when no agent loads them. */
  listOwnMcpHosts?: () => Promise<OwnMcpHosts | "unused" | null>;
  /** Whether an agent works now or has since `time`. */
  agentsWorkedSince?: (time: number) => boolean | Promise<boolean>;
  agentTitle?: (agentId: string) => string | null;
  /** Puts an address to the user in the agent's chat; null when nobody would see it. */
  askUser?: (
    agentId: string,
    ask: { id: string; host: string },
    onAnswer: (answer: NetworkAnswer) => Promise<void>,
  ) => { withdraw: () => void } | null;
  onHoldChanged?: (agentId: string) => void;
  logger?: LoggerLike;
  detect?: () => Promise<SandboxStatus>;
}

const REFRESH_MS = 60_000;

/**
 * API key connections are saved as Codex providers pointed at the service's
 * address; each one's host belongs on the allow list.
 */
export function apiKeyConnections(
  providers: Record<string, unknown>,
): Array<{ label: string; baseUrl: string }> {
  return Object.entries(providers).flatMap(([id, provider]) => {
    const entry = provider as { extends?: unknown; label?: unknown; env?: Record<string, unknown> };
    const baseUrl = entry.env?.OPENAI_BASE_URL;
    if (entry.extends !== "codex" || typeof baseUrl !== "string") return [];
    const name = typeof entry.label === "string" ? entry.label : id;
    return [{ label: `${name}, added with its connection`, baseUrl }];
  });
}

/**
 * Agents started outside the sandbox: the daemon talks to OpenCode's server
 * over loopback, which a sandbox with its own network would cut off.
 */
const OUTSIDE_SANDBOX: Record<string, string> = { opencode: "OpenCode" };

/**
 * Agents' way out to the network: the allow list, the proxy that applies it,
 * today's counts, and the sandbox that makes the proxy the only way out.
 */
export class AgentNetworkController {
  private readonly activity: EgressActivity;
  private entries: AllowedHostEntry[] = [];
  private proxy: EgressProxy | null = null;
  private status: SandboxStatus = { enforced: false, reason: "Starting." };
  private refreshTimer: NodeJS.Timeout | null = null;
  private runtime: AgentNetworkRuntime | null = null;
  private readonly trustedMcpHosts: TrustedMcpHosts;
  private ownMcpHosts: DefaultHost[] = [];
  private ownMcpLook: Promise<void> | null = null;
  /** Kept in memory only: the runtime folder is readable inside the sandbox. */
  private readonly proofKey = randomBytes(32);
  private readonly asks: NetworkAsks;
  private readonly working = new Set<string>();

  constructor(private readonly options: AgentNetworkControllerOptions) {
    this.activity = new EgressActivity(path.join(options.gangerHome, "network", "activity.json"));
    this.trustedMcpHosts = new TrustedMcpHosts(options.gangerHome);
    this.asks = new NetworkAsks({
      raise: (agentId, host, onAnswer) =>
        options.askUser?.(agentId, { id: randomUUID(), host }, onAnswer) ?? null,
      allowAlways: async (host) => {
        await this.setHost(host, true);
      },
      isWorking: (agentId) => this.working.has(agentId),
      onHoldChanged: options.onHoldChanged,
    });
  }

  /** Follows agents, since "allow once" lasts for a turn. */
  agentChanged(agentId: string, state: "working" | "resting" | "closed"): void {
    if (state === "working") {
      this.working.add(agentId);
      return;
    }
    if (this.working.delete(agentId)) this.asks.turnEnded(agentId);
    if (state === "closed") this.asks.forget(agentId);
  }

  /** When an agent stops waiting for the answer about an address; null when it does not wait. */
  holdUntil(agentId: string, host: string): number | null {
    return this.asks.holdUntil(agentId, host);
  }

  private proofFor(agentId: string): string {
    return createHmac("sha256", this.proofKey).update(agentId).digest("base64url");
  }

  private isProof(agentId: string, proof: string): boolean {
    const expected = Buffer.from(this.proofFor(agentId));
    const given = Buffer.from(proof);
    return given.length === expected.length && timingSafeEqual(given, expected);
  }

  async start(input: { listener: DaemonListener; daemonPort: number | null }): Promise<void> {
    await this.activity.load();
    await this.refresh();
    this.status = await (this.options.detect ?? detectSandbox)();
    const runtimeDir = path.join(this.options.gangerHome, "runtime");
    const sandboxed = this.status.enforced;
    this.proxy = await startEgressProxy({
      isAllowed: (host, agentId) =>
        isHostAllowed(this.entries, host) ||
        (agentId !== null && this.hostState(host) !== "off" && this.asks.isGranted(agentId, host)),
      isProof: (agentId, proof) => this.isProof(agentId, proof),
      ask: async (agentId, host, signal) =>
        this.hostState(host) === "unknown" && (await this.asks.ask(agentId, host, signal)),
      closedPort: () => input.daemonPort,
      onRequest: (decision, allowed) =>
        this.activity.record(decision.host, allowed, decision.agentId),
      ...(sandboxed ? { socketPath: path.join(runtimeDir, "egress.sock") } : {}),
    });
    let daemonSocket: string | null = null;
    if (sandboxed && input.daemonPort) {
      daemonSocket = path.join(runtimeDir, "daemon-agents.sock");
      await input.listener.addAgentSocket(daemonSocket);
    }
    const runtime: AgentNetworkRuntime = {
      bwrapPath: this.status.enforced ? this.status.bwrapPath : null,
      nodePath: process.execPath,
      entryPath: sandboxed ? await writeSandboxEntry(runtimeDir) : "",
      ...(sandboxed
        ? {
            launcherPath: await writeSandboxLauncher(runtimeDir),
            filesystem: await this.planFilesystem(),
          }
        : {}),
      sshConfigDir: sandboxed ? await copySystemSshConfig(runtimeDir) : null,
      sshHelperPath: process.platform === "win32" ? "" : await writeSshHelper(runtimeDir),
      proxyPort: this.proxy.port,
      proxySocket: this.proxy.socketPath,
      daemonPort: input.daemonPort,
      daemonSocket,
      localPorts: [],
    };
    this.runtime = runtime;
    await writeAgentNetworkRuntime(this.options.gangerHome, this.currentRuntime());
    setAgentLaunchWrapper((launch) => {
      const wrapped = buildAgentLaunch(this.currentRuntime() ?? runtime, launch, {
        proofFor: (agentId) => this.proofFor(agentId),
      });
      return { command: wrapped.command, args: wrapped.args, env: wrapped.env };
    });
    // Reading the user's plugins runs Claude Code, which had to wait for the proxy.
    void this.refresh();
    this.refreshTimer = setInterval(() => void this.refresh(), REFRESH_MS);
    this.refreshTimer.unref();
    this.options.logger?.info(
      {
        enforced: this.status.enforced,
        reason: this.status.enforced ? null : this.status.reason,
        proxyPort: this.proxy.port,
      },
      "Agent network list ready",
    );
  }

  async getState(): Promise<EgressState> {
    await this.refresh();
    const providers = await this.options.listProviders().catch(() => [] as string[]);
    const today = this.activity.today();
    let allowedToday = 0;
    let blockedToday = 0;
    for (const count of Object.values(today.hosts)) {
      allowedToday += count.allowed;
      blockedToday += count.blocked;
    }
    return {
      enforcement: {
        enforced: this.status.enforced,
        reason: this.status.enforced ? null : this.status.reason,
        uncovered: this.status.enforced
          ? Object.entries(OUTSIDE_SANDBOX)
              .filter(([provider]) => providers.includes(provider))
              .map(([, label]) => label)
          : [],
      },
      allowed: this.entries.map((entry) => ({
        host: entry.host,
        enabled: entry.enabled,
        source: entry.source,
        reason: entry.reason,
        today: Object.entries(today.hosts)
          .filter(([host]) => hostMatches(entry.host, host))
          .reduce((sum, [, count]) => sum + count.allowed, 0),
      })),
      blocked: today.blocked.map((entry) => ({
        host: entry.host,
        at: entry.at,
        agentId: entry.agentId,
        agentTitle: entry.agentId ? (this.options.agentTitle?.(entry.agentId) ?? null) : null,
      })),
      today: { allowed: allowedToday, blocked: blockedToday },
    };
  }

  async setHost(rawHost: string, enabled: boolean): Promise<EgressState> {
    const host = normalizeHostPattern(rawHost);
    if (!host) throw new Error("Enter an address such as api.example.com or *.example.com.");
    const defaults = await this.defaults();
    await this.options.saveSettings(
      setHostEnabled(this.options.readSettings(), defaults, host, enabled),
    );
    if (enabled) this.activity.clearBlocked(host);
    return this.getState();
  }

  /**
   * How an MCP server on this PC starts for an agent: in a sandbox of its own when this system
   * has one, where only the job folder is writable.
   */
  mcpServerLaunch(server: { command: string; args: string[] }): {
    command: string;
    args: string[];
  } {
    return this.runtime ? buildMcpServerLaunch(this.runtime, server) : server;
  }

  private async planFilesystem() {
    const home = os.homedir();
    // Claude Code installed since the last look gets its config moved before it next starts.
    await moveClaudeConfigIntoClaudeFolder(home).catch((error) =>
      this.options.logger?.warn({ err: error }, "Could not move ~/.claude.json into ~/.claude"),
    );
    return planSandboxFilesystem({ home, gangerHome: this.options.gangerHome });
  }

  /** Whether agents may reach a host, and if not, whether that is the user's own choice. */
  hostState(host: string): "allowed" | "off" | "unknown" {
    if (isHostAllowed(this.entries, host)) return "allowed";
    return this.entries.some((entry) => hostMatches(entry.host, host)) ? "off" : "unknown";
  }

  /** Reads the list again now, after something it depends on changed. */
  async reload(): Promise<void> {
    await this.refresh();
  }

  async stop(): Promise<void> {
    if (this.refreshTimer) clearInterval(this.refreshTimer);
    setAgentLaunchWrapper(null);
    this.asks.close();
    this.runtime = null;
    await writeAgentNetworkRuntime(this.options.gangerHome, null).catch(() => undefined);
    await this.proxy?.close();
    await this.activity.flush();
  }

  private async defaults() {
    const providers = await this.options.listProviders().catch(() => []);
    return defaultAllowedHosts({
      providers,
      connections: this.options.listConnections(),
      usage: [...(this.options.listUsageHosts?.() ?? []), ...this.ownMcpHosts],
    });
  }

  private lookAtOwnMcpHosts(): Promise<void> {
    const { listOwnMcpHosts, agentsWorkedSince } = this.options;
    if (!listOwnMcpHosts || !this.runtime) return Promise.resolve();
    this.ownMcpLook ??= (async () => {
      const hosts = await listOwnMcpHosts();
      if (hosts === null) return;
      this.ownMcpHosts =
        hosts === "unused"
          ? []
          : await this.trustedMcpHosts.update(hosts, agentsWorkedSince ?? (() => false));
    })()
      .catch((error) =>
        this.options.logger?.warn({ err: error }, "Could not read Claude Code's MCP addresses"),
      )
      .finally(() => {
        this.ownMcpLook = null;
      });
    return this.ownMcpLook;
  }

  private async refresh(): Promise<void> {
    await this.lookAtOwnMcpHosts();
    this.entries = resolveAllowList(await this.defaults(), this.options.readSettings());
    this.asks.listChanged((host) => this.hostState(host));
    // A folder made since the last look (an agent installed, say) gets its rule now.
    if (this.runtime?.filesystem) this.runtime.filesystem = await this.planFilesystem();
    const runtime = this.currentRuntime();
    if (runtime)
      await writeAgentNetworkRuntime(this.options.gangerHome, runtime).catch(() => undefined);
  }

  private currentRuntime(): AgentNetworkRuntime | null {
    return this.runtime ? { ...this.runtime, localPorts: this.localPorts() } : null;
  }

  private localPorts(): number[] {
    const ports: number[] = [];
    for (const connection of this.options.listConnections()) {
      try {
        const url = new URL(connection.baseUrl);
        const host = url.hostname.replace(/^\[|\]$/g, "");
        if (host !== "127.0.0.1" && host !== "localhost" && host !== "::1") continue;
        ports.push(Number(url.port || (url.protocol === "https:" ? 443 : 80)));
      } catch {
        // Not an address: nothing to forward.
      }
    }
    return ports;
  }
}
