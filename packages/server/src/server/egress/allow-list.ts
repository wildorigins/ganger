/**
 * Which addresses agents may reach. An entry is a host name (`api.anthropic.com`)
 * or a wildcard for its subdomains (`*.githubusercontent.com`). Ganger allows
 * the hosts the user's own agents and connections need; the user adds more and
 * turns any of them off.
 */

export type AllowedHostSource = "default" | "user";

export interface AllowedHostEntry {
  host: string;
  enabled: boolean;
  source: AllowedHostSource;
  /** What needs it, such as "Claude Code". */
  reason: string;
}

export interface DefaultHost {
  host: string;
  reason: string;
}

export interface AllowListSettings {
  /** Addresses the user added. */
  allow?: readonly string[];
  /** Addresses the user turned off, default ones included. */
  off?: readonly string[];
}

/**
 * The hosts each agent needs to work at all: its API, sign-in and token refresh, and the
 * address Ganger asks for the agent's plan limits with the agent's own sign-in.
 */
const PROVIDER_HOSTS: Record<string, DefaultHost[]> = {
  claude: [
    { host: "api.anthropic.com", reason: "Claude Code, and its plan limits" },
    { host: "console.anthropic.com", reason: "Claude Code" },
    { host: "claude.ai", reason: "Claude Code" },
    // Claude Code renews its sign-in here; without it the sign-in runs out after a few hours.
    { host: "platform.claude.com", reason: "Claude Code sign-in" },
    // Connectors added on claude.ai are not called directly: Claude Code sends them all here.
    { host: "mcp-proxy.anthropic.com", reason: "Your claude.ai connectors" },
  ],
  codex: [
    { host: "api.openai.com", reason: "Codex" },
    { host: "chatgpt.com", reason: "Codex, and its plan limits" },
    { host: "auth.openai.com", reason: "Codex sign-in" },
  ],
  copilot: [
    { host: "api.githubcopilot.com", reason: "GitHub Copilot" },
    { host: "*.githubcopilot.com", reason: "GitHub Copilot" },
    { host: "api.github.com", reason: "GitHub Copilot, and its plan limits" },
  ],
  grok: [
    { host: "x.ai", reason: "Grok" },
    { host: "auth.x.ai", reason: "Grok sign-in" },
    { host: "cli-chat-proxy.grok.com", reason: "Grok, and its plan limits" },
    { host: "api.x.ai", reason: "Grok's pictures and videos" },
  ],
  opencode: [{ host: "opencode.ai", reason: "OpenCode, and its plan limits" }],
};

const ALWAYS: DefaultHost[] = [
  { host: "github.com", reason: "Pushing branches and opening pull requests" },
  { host: "api.github.com", reason: "Reading issues and opening pull requests with gh" },
  { host: "ssh.github.com", reason: "Git over SSH on port 443" },
  { host: "registry.npmjs.org", reason: "Installing packages" },
];

export function normalizeHostPattern(raw: string): string | null {
  let value = raw.trim().toLowerCase();
  if (!value) return null;
  if (value.includes("://")) {
    try {
      value = new URL(value).hostname;
    } catch {
      return null;
    }
  }
  value = value.replace(/\/.*$/, "").replace(/\.$/, "");
  const wildcard = value.startsWith("*.");
  const bare = wildcard ? value.slice(2) : value;
  const ipv6 = /^\[?[0-9a-f:]+\]?$/.test(bare) && bare.includes(":");
  const name = ipv6 ? bare.replace(/^\[|\]$/g, "") : bare.replace(/:\d+$/, "");
  if (!ipv6 && !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(name)) {
    return null;
  }
  return wildcard ? `*.${name}` : name;
}

export function hostMatches(pattern: string, host: string): boolean {
  const target = host
    .toLowerCase()
    .replace(/\.$/, "")
    .replace(/^\[|\]$/g, "");
  if (pattern.startsWith("*.")) {
    const suffix = pattern.slice(1);
    return target.endsWith(suffix) && target.length > suffix.length;
  }
  return target === pattern;
}

/**
 * Hosts Ganger allows without being asked: those the configured agents and the
 * user's API key connections need, plus GitHub and npm.
 */
export function defaultAllowedHosts(input: {
  providers: readonly string[];
  connections: ReadonlyArray<{ label: string; baseUrl: string }>;
  usage?: readonly DefaultHost[];
}): DefaultHost[] {
  const hosts: DefaultHost[] = [];
  for (const provider of input.providers) hosts.push(...(PROVIDER_HOSTS[provider] ?? []));
  hosts.push(...(input.usage ?? []));
  for (const connection of input.connections) {
    try {
      const host = normalizeHostPattern(new URL(connection.baseUrl).hostname);
      if (host) hosts.push({ host, reason: connection.label });
    } catch {
      // A connection with an address that does not parse adds nothing.
    }
  }
  hosts.push(...ALWAYS);
  const seen = new Set<string>();
  return hosts.filter((entry) => {
    if (seen.has(entry.host)) return false;
    seen.add(entry.host);
    return true;
  });
}

export function resolveAllowList(
  defaults: readonly DefaultHost[],
  settings: AllowListSettings,
): AllowedHostEntry[] {
  const off = new Set(settings.off ?? []);
  const entries: AllowedHostEntry[] = defaults.map((entry) => ({
    host: entry.host,
    reason: entry.reason,
    source: "default",
    enabled: !off.has(entry.host),
  }));
  const known = new Set(entries.map((entry) => entry.host));
  for (const host of settings.allow ?? []) {
    if (known.has(host)) continue;
    known.add(host);
    entries.push({ host, reason: "", source: "user", enabled: !off.has(host) });
  }
  return entries;
}

export function isHostAllowed(entries: readonly AllowedHostEntry[], host: string): boolean {
  return entries.some((entry) => entry.enabled && hostMatches(entry.host, host));
}

/** The settings after the user turns one address on or off, adding it if it is new. */
export function setHostEnabled(
  settings: AllowListSettings,
  defaults: readonly DefaultHost[],
  host: string,
  enabled: boolean,
): { allow: string[]; off: string[] } {
  const allow = new Set(settings.allow ?? []);
  const off = new Set(settings.off ?? []);
  const isDefault = defaults.some((entry) => entry.host === host);
  if (enabled) {
    off.delete(host);
    if (!isDefault) allow.add(host);
  } else {
    off.add(host);
  }
  return { allow: Array.from(allow).sort(), off: Array.from(off).sort() };
}
