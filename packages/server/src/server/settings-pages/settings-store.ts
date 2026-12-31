import {
  ClaudeMcpSettingsSchema,
  DEFAULT_CLAUDE_MCP_SETTINGS,
  type ClaudeMcpSettings,
} from "@ganger/protocol/claude-mcp";
import {
  CleanupSettingsSchema,
  DEFAULT_CLEANUP_SETTINGS,
  DEFAULT_JOB_DEFAULTS_SETTINGS,
  JobDefaultsSettingsSchema,
  UserMcpServerSchema,
  type CleanupSettings,
  type JobDefaultsSettings,
  type JobDefaultsPatch,
  type SettingsPagesPatch,
  type SettingsPagesState,
  type UserMcpServer,
} from "@ganger/protocol/settings-pages";

import {
  DEFAULT_SHARING_SETTINGS,
  SharingSettingsSchema,
  type SharingSettings,
} from "@ganger/protocol/share";

interface StoredSettings {
  jobDefaults?: JobDefaultsPatch;
  mcpServers?: UserMcpServer[];
  cleanup?: Partial<CleanupSettings>;
  claudeMcp?: Partial<ClaudeMcpSettings>;
  sharing?: Partial<SharingSettings>;
}

export interface SettingsOwner {
  persistedDaemonSettings(): StoredSettings;
  persistAppliedDaemonSettings(patch: StoredSettings): Promise<void>;
}

export interface SettingsPagesStore {
  get(): SettingsPagesState;
  set(patch: SettingsPagesPatch): Promise<SettingsPagesState>;
  /** Runs after every saved change, such as putting a new MCP server's host on the network list. */
  onChange(listener: (state: SettingsPagesState) => void): () => void;
}

/** Saved job defaults over the built-in ones, so a partial or older entry still reads whole. */
export function resolveJobDefaults(stored: JobDefaultsPatch | undefined): JobDefaultsSettings {
  return mergeJobDefaults(DEFAULT_JOB_DEFAULTS_SETTINGS, stored);
}

function mergeJobDefaults(
  current: JobDefaultsSettings,
  patch: JobDefaultsPatch | undefined,
): JobDefaultsSettings {
  const parsed = JobDefaultsSettingsSchema.safeParse({
    ...current,
    ...patch,
    permissions: { ...current.permissions, ...patch?.permissions },
    limits: { ...current.limits, ...patch?.limits },
  });
  return parsed.success ? parsed.data : current;
}

export function resolveCleanup(stored: Partial<CleanupSettings> | undefined): CleanupSettings {
  const parsed = CleanupSettingsSchema.safeParse({ ...DEFAULT_CLEANUP_SETTINGS, ...stored });
  return parsed.success ? parsed.data : DEFAULT_CLEANUP_SETTINGS;
}

export function resolveClaudeMcp(
  stored: Partial<ClaudeMcpSettings> | undefined,
): ClaudeMcpSettings {
  const parsed = ClaudeMcpSettingsSchema.safeParse({ ...DEFAULT_CLAUDE_MCP_SETTINGS, ...stored });
  return parsed.success ? parsed.data : DEFAULT_CLAUDE_MCP_SETTINGS;
}

export function resolveSharing(stored: Partial<SharingSettings> | undefined): SharingSettings {
  const parsed = SharingSettingsSchema.safeParse({ ...DEFAULT_SHARING_SETTINGS, ...stored });
  return parsed.success ? parsed.data : DEFAULT_SHARING_SETTINGS;
}

/**
 * The list as the user will see it: names are unique (the agent sees them as tool prefixes),
 * and a server given to no role is kept but reaches no agent.
 */
export function normalizeMcpServers(servers: readonly UserMcpServer[]): UserMcpServer[] {
  const seen = new Set<string>();
  const result: UserMcpServer[] = [];
  for (const server of servers) {
    const parsed = UserMcpServerSchema.parse(server);
    const key = parsed.name.toLowerCase();
    if (key === "ganger") throw new Error("The name ganger belongs to Ganger's own server.");
    if (seen.has(key)) throw new Error(`There is already a server called ${parsed.name}.`);
    seen.add(key);
    result.push({ ...parsed, roles: Array.from(new Set(parsed.roles)) });
  }
  return result;
}

export function readSettingsPages(stored: StoredSettings): SettingsPagesState {
  return {
    jobDefaults: resolveJobDefaults(stored.jobDefaults),
    mcpServers: (stored.mcpServers ?? []).flatMap((server) => {
      const parsed = UserMcpServerSchema.safeParse(server);
      return parsed.success ? [parsed.data] : [];
    }),
    cleanup: resolveCleanup(stored.cleanup),
    claudeMcp: resolveClaudeMcp(stored.claudeMcp),
    sharing: resolveSharing(stored.sharing),
  };
}

/**
 * The Settings pages' daemon side, kept in config.json under `daemon.jobDefaults`,
 * `daemon.mcpServers`, `daemon.claudeMcp`, `daemon.sharing` and
 * `daemon.cleanup`.
 */
export function createSettingsPagesStore(owner: SettingsOwner): SettingsPagesStore {
  const listeners = new Set<(state: SettingsPagesState) => void>();
  const read = () => readSettingsPages(owner.persistedDaemonSettings());
  return {
    get: read,
    async set(patch) {
      const current = read();
      const next: StoredSettings = {};
      if (patch.jobDefaults) {
        next.jobDefaults = JobDefaultsSettingsSchema.parse({
          ...current.jobDefaults,
          ...patch.jobDefaults,
          permissions: { ...current.jobDefaults.permissions, ...patch.jobDefaults.permissions },
          limits: { ...current.jobDefaults.limits, ...patch.jobDefaults.limits },
        });
      }
      if (patch.mcpServers) next.mcpServers = normalizeMcpServers(patch.mcpServers);
      if (patch.cleanup) {
        next.cleanup = CleanupSettingsSchema.parse({ ...current.cleanup, ...patch.cleanup });
      }
      if (patch.claudeMcp) {
        next.claudeMcp = resolveClaudeMcp({ ...current.claudeMcp, ...patch.claudeMcp });
      }
      if (patch.sharing) next.sharing = resolveSharing({ ...current.sharing, ...patch.sharing });
      if (Object.keys(next).length === 0) return current;
      await owner.persistAppliedDaemonSettings(next);
      const state = read();
      for (const listener of listeners) listener(state);
      return state;
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
