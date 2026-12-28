import { readFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { UserMcpServerTransport } from "@ganger/protocol/settings-pages";
import type { DefaultHost } from "../egress/allow-list.js";

/** A server the user set up in Claude Code. A project's .mcp.json is not theirs and never here. */
export interface OwnMcpServer {
  /** The name Claude Code reports, such as `linear` or `plugin:runpod:runpod`. */
  name: string;
  /** The checkout a server added for one project belongs to; null for every project. */
  project: string | null;
  plugin: string | null;
  transport: UserMcpServerTransport;
}

export interface OwnMcpSources {
  /** CLAUDE_CONFIG_DIR, or ~/.claude. */
  configDir: string;
  /** ~/.claude.json, or the one inside CLAUDE_CONFIG_DIR. */
  configFile: string;
  env: NodeJS.ProcessEnv;
  /** `claude plugin list --json`, run where no project's settings apply. */
  listPlugins: () => Promise<unknown>;
}

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return null;
  }
}

export function claudeConfigFile(env: NodeJS.ProcessEnv): string {
  return path.join(env.CLAUDE_CONFIG_DIR ?? env.HOME ?? os.homedir(), ".claude.json");
}

/** Claude Code fills `${NAME}` and `${NAME:-default}` from its environment. */
function expand(value: string, env: NodeJS.ProcessEnv): string {
  return value.replace(
    /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g,
    (whole, name: string, fallback: string | undefined) => env[name] ?? fallback ?? whole,
  );
}

function stringRecord(value: unknown, env: NodeJS.ProcessEnv): Record<string, string> {
  if (!isObject(value)) return {};
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, entry]) =>
      typeof entry === "string" ? [[key, expand(entry, env)]] : [],
    ),
  );
}

export function parseClaudeMcpTransport(
  value: unknown,
  env: NodeJS.ProcessEnv,
): UserMcpServerTransport | null {
  if (!isObject(value)) return null;
  if (typeof value.url === "string") {
    const url = expand(value.url, env);
    if (!URL.canParse(url)) return null;
    return {
      type: value.type === "sse" ? "sse" : "http",
      url,
      headers: stringRecord(value.headers, env),
    };
  }
  if (typeof value.command !== "string" || !value.command.trim()) return null;
  return {
    type: "stdio",
    command: expand(value.command, env),
    args: Array.isArray(value.args)
      ? value.args.flatMap((arg) => (typeof arg === "string" ? [expand(arg, env)] : []))
      : [],
    env: stringRecord(value.env, env),
  };
}

function parseServers(
  value: unknown,
  env: NodeJS.ProcessEnv,
  describe: (name: string, transport: UserMcpServerTransport) => OwnMcpServer,
): OwnMcpServer[] {
  if (!isObject(value)) return [];
  return Object.entries(value).flatMap(([name, entry]) => {
    const transport = parseClaudeMcpTransport(entry, env);
    return transport ? [describe(name, transport)] : [];
  });
}

/** Plugins a repository can switch on through its own settings are not the user's choice. */
const OWN_PLUGIN_SCOPES = new Set(["user", "synced", "managed"]);

async function readPluginServers(sources: OwnMcpSources): Promise<OwnMcpServer[]> {
  const plugins = await sources.listPlugins().catch(() => null);
  if (!Array.isArray(plugins)) return [];
  const servers = await Promise.all(
    plugins.map(async (plugin: unknown) => {
      if (!isObject(plugin) || plugin.enabled !== true) return [];
      const { id, scope, installPath } = plugin;
      if (typeof id !== "string" || typeof installPath !== "string") return [];
      if (typeof scope !== "string" || !OWN_PLUGIN_SCOPES.has(scope)) return [];
      const pluginName = id.split("@")[0];
      const env = { ...sources.env, CLAUDE_PLUGIN_ROOT: installPath };
      const describe = (name: string, transport: UserMcpServerTransport) => ({
        name: `plugin:${pluginName}:${name}`,
        project: null,
        plugin: pluginName,
        transport,
      });
      const manifest = await readJson(path.join(installPath, ".claude-plugin", "plugin.json"));
      const declared = isObject(manifest) ? manifest.mcpServers : undefined;
      const files = [".mcp.json", ...(Array.isArray(declared) ? declared : [declared])].filter(
        (file): file is string => typeof file === "string",
      );
      const fromFiles = await Promise.all(
        files.map(async (file) => {
          const content = await readJson(path.resolve(installPath, file));
          // A plugin's file may hold the servers directly, without the `mcpServers` key.
          const entries = isObject(content) ? (content.mcpServers ?? content) : null;
          return parseServers(entries, env, describe);
        }),
      );
      return parseServers(declared, env, describe).concat(...fromFiles);
    }),
  );
  return servers.flat();
}

/** The servers in Claude Code's user and local settings, and in the plugins the user enabled. */
export async function readOwnMcpServers(sources: OwnMcpSources): Promise<OwnMcpServer[]> {
  const config = await readJson(sources.configFile);
  const servers: OwnMcpServer[] = [];
  if (isObject(config)) {
    servers.push(
      ...parseServers(config.mcpServers, sources.env, (name, transport) => ({
        name,
        project: null,
        plugin: null,
        transport,
      })),
    );
    for (const [project, entry] of Object.entries(
      isObject(config.projects) ? config.projects : {},
    )) {
      if (!isObject(entry)) continue;
      servers.push(
        ...parseServers(entry.mcpServers, sources.env, (name, transport) => ({
          name,
          project,
          plugin: null,
          transport,
        })),
      );
    }
  }
  return [...servers, ...(await readPluginServers(sources))];
}

/** The servers turned off for a project, by /mcp in a terminal or the switch in Ganger. */
export async function readDisabledMcpServers(
  configFile: string,
  project: string,
): Promise<Set<string>> {
  const config = await readJson(configFile);
  const projects = isObject(config) ? config.projects : null;
  const entry = isObject(projects) ? projects[project] : null;
  const disabled = isObject(entry) ? entry.disabledMcpServers : null;
  return new Set(
    Array.isArray(disabled)
      ? disabled.filter((name): name is string => typeof name === "string")
      : [],
  );
}

function shortName(server: OwnMcpServer): string {
  return server.plugin ? server.name.split(":").slice(2).join(":") : server.name;
}

/**
 * Addresses the user's own online servers need: where each one lives, and where it signs in and
 * renews its sign-in, which Claude Code notes beside the sign-in once it has found it.
 */
export async function ownMcpServerHosts(
  servers: readonly OwnMcpServer[],
  configDir: string,
): Promise<DefaultHost[]> {
  const credentials = await readJson(path.join(configDir, ".credentials.json"));
  const signIns = isObject(credentials) ? credentials.mcpOAuth : null;
  const hosts: DefaultHost[] = [];
  for (const server of servers) {
    if (server.transport.type === "stdio") continue;
    const { url } = server.transport;
    const reason = `${shortName(server)}, from Claude Code`;
    hosts.push({ host: new URL(url).hostname, reason });
    for (const signIn of Object.values(isObject(signIns) ? signIns : {})) {
      if (!isObject(signIn) || signIn.serverUrl !== url || !isObject(signIn.discoveryState)) {
        continue;
      }
      const address = signIn.discoveryState.authorizationServerUrl;
      if (typeof address !== "string" || !URL.canParse(address)) continue;
      hosts.push({
        host: new URL(address).hostname,
        reason: `${shortName(server)} sign-in, from Claude Code`,
      });
    }
  }
  const seen = new Set<string>();
  return hosts.filter(({ host }) => host && !seen.has(host) && Boolean(seen.add(host)));
}

/**
 * The folder Claude Code keeps a project's settings under: the main checkout, also for a job's
 * worktree, or the folder itself outside git.
 */
export async function claudeProjectRoot(cwd: string): Promise<string> {
  let folder = path.resolve(cwd);
  for (;;) {
    const marker = path.join(folder, ".git");
    const info = await stat(marker).catch(() => null);
    if (info?.isDirectory()) return folder;
    if (info?.isFile()) {
      const pointer = /^gitdir:\s*(.+)$/m.exec(await readFile(marker, "utf8"))?.[1]?.trim();
      if (!pointer) return folder;
      const gitDir = path.resolve(folder, pointer);
      const common = await readFile(path.join(gitDir, "commondir"), "utf8").catch(() => null);
      if (common === null) return folder;
      const commonDir = path.resolve(gitDir, common.trim());
      return path.basename(commonDir) === ".git" ? path.dirname(commonDir) : folder;
    }
    const parent = path.dirname(folder);
    if (parent === folder) return path.resolve(cwd);
    folder = parent;
  }
}
