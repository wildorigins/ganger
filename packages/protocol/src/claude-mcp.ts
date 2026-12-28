import { z } from "zod";

/**
 * The MCP servers Claude Code already has, read from Claude Code itself for one project: the
 * user's claude.ai connectors, the servers and plugins they set up, and the project's .mcp.json.
 */

/**
 * `origin` is `claude_ai`, `own` (the user's settings and plugins) or `project`.
 *
 * `status` is `connected`, `connecting`, `failed`, `needs_sign_in`, `needs_address` (Ganger does
 * not know the address yet), `address_off` (the user turned it off on the Network page) or `off`.
 * Both stay strings so a newer host can say more without an older app refusing the message.
 */
export const ClaudeMcpServerSchema = z.object({
  /** What Claude Code calls it, such as `claude.ai Gmail`. */
  name: z.string(),
  label: z.string(),
  origin: z.string(),
  plugin: z.string().nullable(),
  /** An online server's host; null for one that runs on this PC. */
  host: z.string().nullable(),
  /** The command of a server on this PC; null for an online one. */
  command: z.string().nullable(),
  status: z.string(),
  tools: z.number().nullable(),
  error: z.string().nullable(),
  /** Addresses to allow before it can work. */
  blockedHosts: z.array(z.string()),
  enabled: z.boolean(),
  signingIn: z.boolean(),
});
export type ClaudeMcpServer = z.infer<typeof ClaudeMcpServerSchema>;

export const ClaudeMcpStateSchema = z.object({
  /** The checkout whose settings these are; a job's folder counts as its main checkout. */
  project: z.string(),
  servers: z.array(ClaudeMcpServerSchema),
  /**
   * What keeps claude.ai connectors from loading: the name of the setting that replaces the
   * claude.ai sign-in, `signed_out`, or null when nothing does.
   */
  connectorsOff: z.string().nullable(),
});
export type ClaudeMcpState = z.infer<typeof ClaudeMcpStateSchema>;

/** How Ganger uses the servers Claude Code has, saved as `daemon.claudeMcp`. */
export const ClaudeMcpSettingsSchema = z.object({
  /** Claude jobs and chats load Claude Code's own servers. */
  useClaudeServers: z.boolean(),
  /** Other agents get the user's own servers too. claude.ai connectors never leave Claude Code. */
  shareOwnServers: z.boolean(),
});
export type ClaudeMcpSettings = z.infer<typeof ClaudeMcpSettingsSchema>;

export const DEFAULT_CLAUDE_MCP_SETTINGS: ClaudeMcpSettings = {
  useClaudeServers: true,
  shareOwnServers: false,
};

export const DaemonClaudeMcpGetStateRequestSchema = z.object({
  type: z.literal("daemon.claude_mcp.get_state.request"),
  requestId: z.string(),
  cwd: z.string(),
  /** Asks Claude Code again instead of answering from the last look. */
  refresh: z.boolean().optional(),
});

export const DaemonClaudeMcpSetServerEnabledRequestSchema = z.object({
  type: z.literal("daemon.claude_mcp.set_server_enabled.request"),
  requestId: z.string(),
  cwd: z.string(),
  name: z.string(),
  enabled: z.boolean(),
});

export const DaemonClaudeMcpStartSignInRequestSchema = z.object({
  type: z.literal("daemon.claude_mcp.start_sign_in.request"),
  requestId: z.string(),
  cwd: z.string(),
  name: z.string(),
});

const StateResultPayload = z
  .object({
    requestId: z.string(),
    state: ClaudeMcpStateSchema.nullable(),
    error: z.string().nullable(),
  })
  .passthrough();

export const DaemonClaudeMcpGetStateResponseSchema = z.object({
  type: z.literal("daemon.claude_mcp.get_state.response"),
  payload: StateResultPayload,
});

export const DaemonClaudeMcpSetServerEnabledResponseSchema = z.object({
  type: z.literal("daemon.claude_mcp.set_server_enabled.response"),
  payload: StateResultPayload,
});

export const DaemonClaudeMcpStartSignInResponseSchema = z.object({
  type: z.literal("daemon.claude_mcp.start_sign_in.response"),
  payload: z
    .object({
      requestId: z.string(),
      /** The page to open in the browser; null when the server needed no sign-in after all. */
      url: z.string().nullable(),
      error: z.string().nullable(),
    })
    .passthrough(),
});
