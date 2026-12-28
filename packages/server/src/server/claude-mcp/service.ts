import http from "node:http";
import { stat } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import type { McpServerConfig } from "@ganger/protocol/agent-types";
import type {
  ClaudeMcpServer,
  ClaudeMcpSettings,
  ClaudeMcpState,
} from "@ganger/protocol/claude-mcp";
import {
  claudeSettingsPaths,
  listClaudePlugins,
  readServerStartError,
  type ClaudeMcpControl,
  type ClaudeMcpServerStatus,
} from "../agent/providers/claude/mcp-control.js";
import {
  claudeConfigFile,
  claudeProjectRoot,
  ownMcpServerHosts,
  readDisabledMcpServers,
  readOwnMcpServers,
  type OwnMcpServer,
} from "./own-servers.js";
import type { OwnMcpHosts } from "./trusted-hosts.js";

export type HostState = "allowed" | "off" | "unknown";

export interface ClaudeMcpLauncher {
  binary: string;
  env: NodeJS.ProcessEnv;
  open(cwd: string): ClaudeMcpControl;
}

export interface ClaudeMcpServiceOptions {
  settings: () => ClaudeMcpSettings;
  /** How Claude Code starts for a job; null when it is not set up here. */
  launcher: () => Promise<ClaudeMcpLauncher | null>;
  hostState: (host: string) => HostState;
  /** Reads the network list again, after a sign-in told Claude Code a new address. */
  reloadNetwork: () => Promise<void>;
  /** Puts a server on this PC in its own sandbox, for agents other than Claude Code. */
  sandbox: (server: { command: string; args: string[] }) => { command: string; args: string[] };
  logger: { warn(obj: object, msg: string): void };
  timing?: Partial<typeof TIMING>;
  readStartError?: typeof readServerStartError;
  listPlugins?: typeof listClaudePlugins;
}

const TIMING = {
  pollMs: 250,
  /** claude.ai connectors join the list about half a second after the rest. */
  settleMs: 1_500,
  /** A server still starting then shows as connecting, and the page asks again. */
  giveUpMs: 5_000,
  /** How long the process stays after the last question, so a switch answers at once. */
  idleMs: 60_000,
  signInMs: 5 * 60_000,
};

/** Where the programs that fetch a server before running it get it from. */
const PACKAGE_HOSTS: Record<string, string[]> = {
  npx: ["registry.npmjs.org"],
  bunx: ["registry.npmjs.org"],
  pnpm: ["registry.npmjs.org"],
  uvx: ["pypi.org", "files.pythonhosted.org"],
  uv: ["pypi.org", "files.pythonhosted.org"],
  pipx: ["pypi.org", "files.pythonhosted.org"],
};

interface Probe {
  control: ClaudeMcpControl;
  env: NodeJS.ProcessEnv;
  statuses: ClaudeMcpServerStatus[];
  /** The list has stopped growing, so later questions need not wait for that. */
  complete: boolean;
  connectorsOff: string | null;
  startErrors: Map<string, string | null>;
  idle: NodeJS.Timeout | null;
}

interface SignIn {
  server: http.Server;
  timer: NodeJS.Timeout;
  error: string | null;
}

const CLAUDE_AI_PREFIX = "claude.ai ";

function describeServer(status: ClaudeMcpServerStatus): {
  label: string;
  origin: "claude_ai" | "own" | "project";
  plugin: string | null;
} {
  const { name, scope } = status;
  if (scope === "claudeai" || status.config?.type === "claudeai-proxy") {
    const label = name.startsWith(CLAUDE_AI_PREFIX) ? name.slice(CLAUDE_AI_PREFIX.length) : name;
    return { label, origin: "claude_ai", plugin: null };
  }
  if (name.startsWith("plugin:")) {
    const [, plugin, ...rest] = name.split(":");
    return { label: rest.join(":") || name, origin: "own", plugin: plugin ?? null };
  }
  return { label: name, origin: scope === "project" ? "project" : "own", plugin: null };
}

function commandLine(config: { command: string; args?: string[] }): string {
  const program = config.command.split("/").at(-1) ?? config.command;
  return [program, ...(config.args ?? [])].join(" ");
}

/**
 * The MCP servers Claude Code has: whose they are, which addresses they need, what they answer,
 * and the switches and sign-ins the user makes from Ganger.
 */
export class ClaudeMcpService {
  private readonly probes = new Map<string, Promise<Probe>>();
  private readonly signIns = new Map<string, SignIn>();
  private readonly timing: typeof TIMING;
  private pluginCache: { signature: string; plugins: unknown } | null = null;
  private stopped = false;

  constructor(private readonly options: ClaudeMcpServiceOptions) {
    this.timing = { ...TIMING, ...options.timing };
  }

  /** The user's own servers' addresses; `unused` when no job loads them, null when unreadable. */
  async ownHosts(): Promise<OwnMcpHosts | "unused" | null> {
    const { useClaudeServers, shareOwnServers } = this.options.settings();
    if (!useClaudeServers && !shareOwnServers) return "unused";
    try {
      const own = await this.ownServers();
      if (!own) return null;
      return {
        hosts: await ownMcpServerHosts(own.servers, own.configDir),
        complete: own.complete,
      };
    } catch (error) {
      this.options.logger.warn({ err: error }, "Could not read Claude Code's own MCP servers");
      return null;
    }
  }

  /** The user's own servers for an agent that is not Claude Code, when they chose to share them. */
  async sharedServers(cwd: string): Promise<Record<string, McpServerConfig>> {
    if (!this.options.settings().shareOwnServers) return {};
    const own = await this.ownServers().catch(() => null);
    if (!own) return {};
    const project = await claudeProjectRoot(cwd);
    const disabled = await readDisabledMcpServers(own.configFile, project);
    const result: Record<string, McpServerConfig> = {};
    for (const server of own.servers) {
      if (server.plugin || disabled.has(server.name)) continue;
      if (server.project !== null && server.project !== project) continue;
      const { transport } = server;
      if (transport.type !== "stdio") {
        result[server.name] = {
          type: transport.type,
          url: transport.url,
          ...(Object.keys(transport.headers).length > 0 ? { headers: transport.headers } : {}),
        };
        continue;
      }
      const launch = this.options.sandbox({ command: transport.command, args: transport.args });
      result[server.name] = {
        type: "stdio",
        command: launch.command,
        ...(launch.args.length > 0 ? { args: launch.args } : {}),
        ...(Object.keys(transport.env).length > 0 ? { env: transport.env } : {}),
      };
    }
    return result;
  }

  async getState(cwd: string, refresh = false): Promise<ClaudeMcpState> {
    const project = await claudeProjectRoot(cwd);
    const signingIn = [...this.signIns.keys()].some((key) => key.startsWith(`${project}\n`));
    // The process waiting for a sign-in is the only one that can finish it.
    if (refresh && !signingIn) await this.closeProbe(project);
    const probe = await this.probe(project);
    await this.settle(probe);
    return this.describe(project, probe);
  }

  async setEnabled(cwd: string, name: string, enabled: boolean): Promise<ClaudeMcpState> {
    const project = await claudeProjectRoot(cwd);
    const probe = await this.probe(project);
    await probe.control.setEnabled(name, enabled);
    probe.startErrors.delete(name);
    await this.settle(probe);
    return this.describe(project, probe);
  }

  /**
   * Claude Code runs in the sandbox, where a browser can't reach the port it would listen on. So
   * Ganger waits for the browser outside and hands Claude Code the address it came back with.
   */
  async startSignIn(cwd: string, name: string): Promise<string | null> {
    const project = await claudeProjectRoot(cwd);
    const probe = await this.probe(project);
    const key = `${project}\n${name}`;
    this.endSignIn(key);
    const server = http.createServer((request, response) => {
      const port = (server.address() as AddressInfo).port;
      const url = new URL(request.url ?? "/", `http://localhost:${port}`);
      if (url.pathname !== "/callback") {
        response.writeHead(404).end();
        return;
      }
      void this.finishSignIn(project, name, url.toString()).then((error) => {
        response.writeHead(error ? 400 : 200, { "content-type": "text/plain; charset=utf-8" });
        response.end(
          error
            ? `The sign-in did not finish: ${error}`
            : "You're signed in. Close this page and go back to Ganger.",
        );
        return undefined;
      });
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const timer = setTimeout(() => this.endSignIn(key), this.timing.signInMs);
    timer.unref();
    this.signIns.set(key, { server, timer, error: null });
    try {
      const port = (server.address() as AddressInfo).port;
      const url = await probe.control.startSignIn(name, `http://localhost:${port}/callback`);
      if (!url) this.endSignIn(key);
      return url;
    } catch (error) {
      this.endSignIn(key);
      throw error;
    }
  }

  /** Forgets the process, so the next question starts one with today's settings. */
  async reset(): Promise<void> {
    await Promise.all([...this.probes.keys()].map((project) => this.closeProbe(project)));
  }

  async stop(): Promise<void> {
    this.stopped = true;
    for (const key of this.signIns.keys()) this.endSignIn(key);
    await this.reset();
  }

  private async finishSignIn(
    project: string,
    name: string,
    callbackUrl: string,
  ): Promise<string | null> {
    const key = `${project}\n${name}`;
    if (!this.signIns.has(key)) return "it was already finished or took too long.";
    try {
      const probe = await this.probe(project);
      await probe.control.finishSignIn(name, callbackUrl);
      await this.options.reloadNetwork();
      // Signed in already; a server that does not come back shows that on its own row.
      await probe.control.reconnect(name).catch(() => undefined);
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    } finally {
      this.endSignIn(key);
    }
  }

  private endSignIn(key: string): void {
    const signIn = this.signIns.get(key);
    if (!signIn) return;
    this.signIns.delete(key);
    clearTimeout(signIn.timer);
    // Lets the page the browser is waiting for go out first.
    signIn.server.close();
  }

  private async ownServers(): Promise<{
    servers: OwnMcpServer[];
    configDir: string;
    configFile: string;
    complete: boolean;
  } | null> {
    const launcher = await this.options.launcher();
    if (!launcher) return null;
    const { configDir, pluginSources } = claudeSettingsPaths(launcher.env);
    const configFile = claudeConfigFile(launcher.env);
    const times = await Promise.all(
      pluginSources.map((source) =>
        stat(source)
          .then((info) => info.mtimeMs)
          .catch(() => 0),
      ),
    );
    const signature = times.join(" ");
    let complete = true;
    if (this.pluginCache?.signature !== signature) {
      const list = this.options.listPlugins ?? listClaudePlugins;
      try {
        this.pluginCache = { signature, plugins: await list(launcher) };
      } catch (error) {
        complete = false;
        this.options.logger.warn({ err: error }, "Could not read Claude Code's plugins");
      }
    }
    const plugins = this.pluginCache?.plugins ?? [];
    const servers = await readOwnMcpServers({
      configDir,
      configFile,
      env: launcher.env,
      listPlugins: async () => plugins,
    });
    return { servers, configDir, configFile, complete };
  }

  private probe(project: string): Promise<Probe> {
    if (this.stopped) throw new Error("Ganger is stopping.");
    const existing = this.probes.get(project);
    if (existing) return existing;
    const opening = this.openProbe(project);
    this.probes.set(project, opening);
    opening.catch(() => {
      if (this.probes.get(project) === opening) this.probes.delete(project);
    });
    return opening;
  }

  private async openProbe(project: string): Promise<Probe> {
    const launcher = await this.options.launcher();
    if (!launcher) throw new Error("Claude Code isn't set up on this PC.");
    const control = launcher.open(project);
    control.onExit(() => {
      this.probes.delete(project);
    });
    try {
      const connectorsOff = await control.connectorsOff();
      const probe: Probe = {
        control,
        env: launcher.env,
        statuses: [],
        complete: false,
        connectorsOff,
        startErrors: new Map(),
        idle: null,
      };
      return probe;
    } catch (error) {
      await control.close().catch(() => undefined);
      throw error;
    }
  }

  private async closeProbe(project: string): Promise<void> {
    const opening = this.probes.get(project);
    if (!opening) return;
    this.probes.delete(project);
    const probe = await opening.catch(() => null);
    if (!probe) return;
    if (probe.idle) clearTimeout(probe.idle);
    await probe.control.close().catch(() => undefined);
  }

  /** Waits until every server has answered or failed, and the list has stopped growing. */
  private async settle(probe: Probe): Promise<void> {
    const started = Date.now();
    let unchangedSince = started;
    let names = "";
    for (;;) {
      probe.statuses = await probe.control.status();
      const now = Date.now();
      const current = probe.statuses.map((status) => status.name).join("\n");
      if (current !== names) {
        names = current;
        unchangedSince = now;
      }
      const pending = probe.statuses.some((status) => status.status === "pending");
      if (now - unchangedSince >= this.timing.settleMs) probe.complete = true;
      if (!pending && probe.complete) break;
      if (now - started >= this.timing.giveUpMs) break;
      await new Promise((resolve) => setTimeout(resolve, this.timing.pollMs));
    }
  }

  private async describe(project: string, probe: Probe): Promise<ClaudeMcpState> {
    this.keepFor(project, probe);
    const servers = await Promise.all(
      probe.statuses
        .filter((status) => status.config?.type !== "sdk")
        .map((status) => this.describeServer(project, probe, status)),
    );
    return { project, servers, connectorsOff: probe.connectorsOff };
  }

  private keepFor(project: string, probe: Probe): void {
    if (probe.idle) clearTimeout(probe.idle);
    probe.idle = setTimeout(() => {
      if ([...this.signIns.keys()].some((key) => key.startsWith(`${project}\n`))) {
        this.keepFor(project, probe);
        return;
      }
      void this.closeProbe(project);
    }, this.timing.idleMs);
    probe.idle.unref();
  }

  private async describeServer(
    project: string,
    probe: Probe,
    status: ClaudeMcpServerStatus,
  ): Promise<ClaudeMcpServer> {
    const base = this.describeConfig(project, status);
    if (!base.enabled) return { ...base, status: "off" };
    const blockedHosts = this.blockedHosts(base, status);
    if (blockedHosts.length > 0) {
      const off = blockedHosts.some((host) => this.options.hostState(host) === "off");
      return { ...base, tools: null, status: off ? "address_off" : "needs_address", blockedHosts };
    }
    if (status.status === "connected") return { ...base, status: "connected" };
    if (status.status === "needs-auth") return { ...base, status: "needs_sign_in" };
    if (status.status === "pending") return base;
    const config = status.config;
    // Claude Code only says that the connection closed when a program stops at once.
    const unexplained = !base.error || /connection closed/i.test(base.error);
    if (config && "command" in config && unexplained) {
      const shown = await this.startError(project, probe, status.name, config);
      return { ...base, status: "failed", error: shown ?? base.error };
    }
    return { ...base, status: "failed" };
  }

  private describeConfig(project: string, status: ClaudeMcpServerStatus): ClaudeMcpServer {
    const config = status.config;
    const online = config && "url" in config && URL.canParse(config.url);
    return {
      ...describeServer(status),
      name: status.name,
      host: online ? new URL(config.url).hostname : null,
      command: config && "command" in config ? commandLine(config) : null,
      status: "connecting",
      tools: status.status === "connected" ? (status.tools?.length ?? 0) : null,
      error: status.error ?? null,
      blockedHosts: [],
      enabled: status.status !== "disabled",
      signingIn: this.signIns.has(`${project}\n${status.name}`),
    };
  }

  private blockedHosts(server: ClaudeMcpServer, status: ClaudeMcpServerStatus): string[] {
    const needed: string[] = [];
    // A connector goes through Anthropic's address, not to the one it is for.
    if (server.host && server.origin !== "claude_ai") needed.push(server.host);
    const config = status.config;
    if (config && "command" in config && status.status !== "connected") {
      needed.push(...(PACKAGE_HOSTS[config.command.split("/").at(-1) ?? ""] ?? []));
    }
    return needed.filter((host) => this.options.hostState(host) !== "allowed");
  }

  private async startError(
    project: string,
    probe: Probe,
    name: string,
    server: { command: string; args?: string[]; env?: Record<string, string> },
  ): Promise<string | null> {
    const known = probe.startErrors.get(name);
    if (known !== undefined) return known;
    const read = this.options.readStartError ?? readServerStartError;
    const error = await read({
      command: server.command,
      args: server.args ?? [],
      env: { ...probe.env, ...server.env },
      cwd: project,
    });
    probe.startErrors.set(name, error);
    return error;
  }
}
