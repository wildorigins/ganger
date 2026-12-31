import { z } from "zod";
import { ClaudeMcpSettingsSchema } from "./claude-mcp.js";
import { SharingSettingsSchema } from "./share.js";
import { DEFAULT_JOB_DEFAULTS, JOB_ACTION_LEVELS, type JobDefaults } from "./jobs.js";

/**
 * Settings the daemon keeps for Ganger's Settings pages, saved in config.json under `daemon`:
 *
 * - `daemon.jobDefaults`: what a new job's agent may do and when it stops (Permissions and limits).
 * - `daemon.mcpServers`: the MCP servers the user adds for agents (MCP servers).
 * - `daemon.claudeMcp`: how agents use the servers Claude Code already has (MCP servers).
 * - `daemon.sharing`: how jobs are shared with the user's other PC (Your PCs).
 * - `daemon.cleanup`: how long job folders and chats are kept (Storage).
 */

/** Allowed lets the agent go ahead, Never refuses it, Ask first asks the user. */
export const JobPermissionLevelSchema = z.enum(JOB_ACTION_LEVELS);

export const JobPermissionDefaultsSchema = z.object({
  edit: JobPermissionLevelSchema,
  run: JobPermissionLevelSchema,
  install: JobPermissionLevelSchema,
  commit: JobPermissionLevelSchema,
  push: JobPermissionLevelSchema,
});

export const JobLimitsSchema = z.object({
  /** A job's agent stops once it has worked this many minutes in one go. */
  minutes: z.number().int().min(1),
  /** A job's agent stops once it has used this many tokens in one go. */
  tokens: z.number().int().min(1),
});

/**
 * The jobs side's `JobDefaults` (permissions and limits, which each job keeps from the moment it
 * starts) plus the limits that apply across jobs.
 */
export const JobDefaultsSettingsSchema = z.object({
  /** Each kind of action's level for a new job; a job can change its own. */
  permissions: JobPermissionDefaultsSchema,
  limits: JobLimitsSchema,
  /** How many job agents work at the same time; more jobs wait their turn. */
  maxRunningAgents: z.number().int().min(1).max(32),
  /**
   * New jobs wait (or go to the fallback agent) once a plan's fullest window reaches this
   * percent. 100 means they never pause.
   */
  pausePlanAtPercent: z.number().int().min(1).max(100),
  /** The provider jobs move to while the workers' own agent is paused; null means they wait. */
  fallbackProvider: z.string().min(1).nullable(),
});
export type JobDefaultsSettings = z.infer<typeof JobDefaultsSettingsSchema>;

export const DEFAULT_JOB_DEFAULTS_SETTINGS: JobDefaultsSettings = {
  permissions: DEFAULT_JOB_DEFAULTS.permissions,
  limits: DEFAULT_JOB_DEFAULTS.limits,
  maxRunningAgents: 3,
  pausePlanAtPercent: 90,
  fallbackProvider: null,
};

/** The part a new job takes with it. */
export function jobDefaultsFromSettings(settings: JobDefaultsSettings): JobDefaults {
  return { permissions: settings.permissions, limits: settings.limits };
}

export const JobDefaultsPatchSchema = z.object({
  permissions: JobPermissionDefaultsSchema.partial().optional(),
  limits: JobLimitsSchema.partial().optional(),
  maxRunningAgents: JobDefaultsSettingsSchema.shape.maxRunningAgents.optional(),
  pausePlanAtPercent: JobDefaultsSettingsSchema.shape.pausePlanAtPercent.optional(),
  fallbackProvider: JobDefaultsSettingsSchema.shape.fallbackProvider.optional(),
});
export type JobDefaultsPatch = z.infer<typeof JobDefaultsPatchSchema>;

/** The job roles an MCP server can be given to. */
export const MCP_SERVER_ROLES = ["planner", "worker", "reviewer"] as const;
export const McpServerRoleSchema = z.enum(MCP_SERVER_ROLES);
export type McpServerRole = z.infer<typeof McpServerRoleSchema>;

const OnlineMcpTransportFields = {
  url: z.string().trim().url(),
  headers: z.record(z.string(), z.string()).default({}),
};

// One literal per option: the generated wire validators match a discriminator by literal only.
export const UserMcpServerTransportSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("stdio"),
    command: z.string().trim().min(1),
    args: z.array(z.string()).default([]),
    env: z.record(z.string(), z.string()).default({}),
  }),
  z.object({ type: z.literal("http"), ...OnlineMcpTransportFields }),
  z.object({ type: z.literal("sse"), ...OnlineMcpTransportFields }),
]);
export type UserMcpServerTransport = z.infer<typeof UserMcpServerTransportSchema>;

/** Names become tool prefixes for agents, so they keep to letters, digits, dots and dashes. */
export const MCP_SERVER_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;

export const UserMcpServerSchema = z.object({
  name: z.string().regex(MCP_SERVER_NAME_PATTERN),
  description: z.string().max(200).default(""),
  enabled: z.boolean(),
  roles: z.array(McpServerRoleSchema),
  transport: UserMcpServerTransportSchema,
});
export type UserMcpServer = z.infer<typeof UserMcpServerSchema>;

/** Days to keep things; null keeps them for good. */
const KeepDaysSchema = z.number().int().min(1).nullable();

export const CleanupSettingsSchema = z.object({
  /** A merged job's folder goes this many days after the merge. Its branch and chat stay. */
  mergedJobFolderDays: KeepDaysSchema,
  /** A job thrown away (archived without merging) goes, folder and chat, after this many days. */
  discardedJobDays: KeepDaysSchema,
  /** Chats of finished jobs and sessions are kept this many days after their last message. */
  chatHistoryDays: KeepDaysSchema,
  /** The space Ganger aims to stay under, in bytes; the oldest merged folders go first. */
  limitBytes: z.number().int().min(1),
});
export type CleanupSettings = z.infer<typeof CleanupSettingsSchema>;

export const DEFAULT_CLEANUP_SETTINGS: CleanupSettings = {
  mergedJobFolderDays: 7,
  discardedJobDays: 1,
  chatHistoryDays: 182,
  limitBytes: 10 * 1024 ** 3,
};

export const SettingsPagesStateSchema = z.object({
  jobDefaults: JobDefaultsSettingsSchema,
  mcpServers: z.array(UserMcpServerSchema),
  cleanup: CleanupSettingsSchema,
  /** Absent from a host that does not read Claude Code's servers yet. */
  claudeMcp: ClaudeMcpSettingsSchema.optional(),
  /** Absent from a host that does not share jobs yet. */
  sharing: SharingSettingsSchema.optional(),
});
export type SettingsPagesState = z.infer<typeof SettingsPagesStateSchema>;

export const SettingsPagesPatchSchema = z.object({
  jobDefaults: JobDefaultsPatchSchema.optional(),
  /** The whole list; servers left out are removed. */
  mcpServers: z.array(UserMcpServerSchema).optional(),
  cleanup: CleanupSettingsSchema.partial().optional(),
  claudeMcp: ClaudeMcpSettingsSchema.partial().optional(),
  sharing: SharingSettingsSchema.partial().optional(),
});
export type SettingsPagesPatch = z.infer<typeof SettingsPagesPatchSchema>;

export const StorageAreaSchema = z.object({
  bytes: z.number(),
  count: z.number(),
});

export const StorageUsageSchema = z.object({
  /** Job and workspace folders Ganger made. */
  jobFolders: StorageAreaSchema,
  /** Chats, activity and logs in Ganger's own folder. */
  history: StorageAreaSchema,
  /** Where job folders live, with the home folder shown as `~`. */
  jobFoldersPath: z.string(),
  /** The same folder as an absolute path, for opening it. */
  jobFoldersAbsolutePath: z.string(),
  /** When the last clean-up ran and what it freed. */
  lastCleanup: z.object({ at: z.string(), freedBytes: z.number(), removed: z.number() }).nullable(),
});
export type StorageUsage = z.infer<typeof StorageUsageSchema>;

export const DaemonSettingsPagesGetRequestSchema = z.object({
  type: z.literal("daemon.settings_pages.get.request"),
  requestId: z.string(),
});

export const DaemonSettingsPagesSetRequestSchema = z.object({
  type: z.literal("daemon.settings_pages.set.request"),
  requestId: z.string(),
  patch: SettingsPagesPatchSchema,
});

export const DaemonStorageGetUsageRequestSchema = z.object({
  type: z.literal("daemon.storage.get_usage.request"),
  requestId: z.string(),
});

export const DaemonStorageCleanUpRequestSchema = z.object({
  type: z.literal("daemon.storage.clean_up.request"),
  requestId: z.string(),
});

export const ProvidersLocalStartRuntimeRequestSchema = z.object({
  type: z.literal("providers.local.start_runtime.request"),
  requestId: z.string(),
  runtimeId: z.string(),
});

export const DaemonSettingsPagesGetResponseSchema = z.object({
  type: z.literal("daemon.settings_pages.get.response"),
  payload: z.object({ requestId: z.string(), settings: SettingsPagesStateSchema }).passthrough(),
});

export const DaemonSettingsPagesSetResponseSchema = z.object({
  type: z.literal("daemon.settings_pages.set.response"),
  payload: z
    .object({
      requestId: z.string(),
      settings: SettingsPagesStateSchema,
      error: z.string().nullable(),
    })
    .passthrough(),
});

export const DaemonStorageGetUsageResponseSchema = z.object({
  type: z.literal("daemon.storage.get_usage.response"),
  payload: z.object({ requestId: z.string(), usage: StorageUsageSchema }).passthrough(),
});

export const DaemonStorageCleanUpResponseSchema = z.object({
  type: z.literal("daemon.storage.clean_up.response"),
  payload: z
    .object({
      requestId: z.string(),
      usage: StorageUsageSchema,
      freedBytes: z.number(),
      removed: z.number(),
      error: z.string().nullable(),
    })
    .passthrough(),
});

export const ProvidersLocalStartRuntimeResponseSchema = z.object({
  type: z.literal("providers.local.start_runtime.response"),
  payload: z
    .object({ requestId: z.string(), running: z.boolean(), error: z.string().nullable() })
    .passthrough(),
});
