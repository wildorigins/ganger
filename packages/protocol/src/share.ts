import { z } from "zod";

/** Jobs shared between two PCs linked in Wild OS. Each PC answers for its own side. */

export const SharingSettingsSchema = z.object({
  /** Copy every job to the other PC at each checkpoint. */
  keepCopies: z.boolean(),
  /** Keep this PC from going to sleep while agents work, on mains power only. */
  stayAwake: z.boolean(),
  /** `here` is the PC the user is at, `quieter` the one with less to do, or a PC's server id. */
  newJobsOn: z.string(),
  /** Projects, templates and schedules are kept the same on linked PCs. */
  sameProjects: z.boolean(),
  /** So are the addresses agents may reach, and what they may do. */
  sameNetwork: z.boolean(),
  sameMcpServers: z.boolean(),
  /** Files such as `.env` go along with a job. */
  sendSecrets: z.boolean(),
});
export type SharingSettings = z.infer<typeof SharingSettingsSchema>;

export const DEFAULT_SHARING_SETTINGS: SharingSettings = {
  keepCopies: true,
  stayAwake: true,
  newJobsOn: "here",
  sameProjects: true,
  sameNetwork: true,
  sameMcpServers: true,
  sendSecrets: true,
};

export const SharePeerSchema = z.object({
  /** Null until this PC has reached the other one once. */
  serverId: z.string().nullable(),
  name: z.string(),
  type: z.enum(["laptop", "desktop"]),
  /** In reach now, on the same network or over the user's own VPN. */
  online: z.boolean(),
});
export type SharePeer = z.infer<typeof SharePeerSchema>;

export const JobMovePhaseSchema = z.enum(["finishing", "copying", "checking", "starting"]);

export const JobMoveSchema = z.object({
  agentId: z.string(),
  peerName: z.string(),
  direction: z.enum(["to", "from"]),
  phase: JobMovePhaseSchema,
  /** Being rebuilt from an earlier copy, because the other PC is out of reach. */
  fromCopy: z.boolean(),
});
export type JobMove = z.infer<typeof JobMoveSchema>;

/** Another PC's job, as this PC last got it. */
export const JobCopySchema = z.object({
  agentId: z.string(),
  at: z.string(),
  fromServerId: z.string().nullable(),
  fromName: z.string(),
  title: z.string().nullable(),
  provider: z.string(),
  projectName: z.string(),
  working: z.boolean(),
});
export type JobCopy = z.infer<typeof JobCopySchema>;

export const SharedJobStateSchema = z.object({
  agentId: z.string(),
  /** `held` waits for the user to choose between this version and the other PC's. */
  state: z.enum(["here", "away", "held"]),
  peerName: z.string().nullable(),
  /** The other PC has a version of its own. */
  rival: z.boolean(),
  /** When the other PC last got a copy of this job. */
  copiedAt: z.string().nullable(),
});
export type SharedJobState = z.infer<typeof SharedJobStateSchema>;

export const ShareStateSchema = z.object({
  self: z.object({ serverId: z.string(), name: z.string(), type: z.enum(["laptop", "desktop"]) }),
  peers: z.array(SharePeerSchema),
  jobs: z.array(SharedJobStateSchema),
  copies: z.array(JobCopySchema),
  moves: z.array(JobMoveSchema),
  settings: SharingSettingsSchema,
});
export type ShareState = z.infer<typeof ShareStateSchema>;

export const MoveCheckSchema = z.object({
  changedFiles: z.number(),
  /** Names only, such as `.env`. */
  settingsFiles: z.array(z.string()),
  agentLabel: z.string(),
  /** Why the other PC can't take it, in words for the user; null when it can. */
  refusal: z.string().nullable(),
  /** Tools the project uses that the other PC lacks, such as "Node 22". */
  missingTools: z.array(z.string()),
});
export type MoveCheck = z.infer<typeof MoveCheckSchema>;

export const JobVersionSchema = z.object({
  files: z.number(),
  added: z.number(),
  removed: z.number(),
  /** Time the agent worked since the two versions were the same. */
  workedMs: z.number(),
  summary: z.string().nullable(),
  checks: z.enum(["passed", "failed", "running"]).nullable(),
});
export type JobVersion = z.infer<typeof JobVersionSchema>;

export const JobVersionsSchema = z.object({
  /** When the two versions were last the same. */
  sameUntil: z.string(),
  here: JobVersionSchema,
  there: JobVersionSchema,
  peerName: z.string(),
});
export type JobVersions = z.infer<typeof JobVersionsSchema>;

const request = { requestId: z.string() };
const outcome = { requestId: z.string(), error: z.string().nullable() };

export const ShareStateGetRequestSchema = z.object({
  type: z.literal("share.state.get.request"),
  ...request,
  observe: z.boolean().optional(),
});
export const ShareStateGetResponseSchema = z.object({
  type: z.literal("share.state.get.response"),
  payload: z.object({
    requestId: z.string(),
    subscriptionId: z.string().optional(),
    state: ShareStateSchema,
  }),
});
export const ShareStateChangedSchema = z.object({
  type: z.literal("share.state.changed"),
  payload: z.object({ subscriptionId: z.string(), state: ShareStateSchema }),
});

export const ShareSettingsSetRequestSchema = z.object({
  type: z.literal("share.settings.set.request"),
  ...request,
  settings: SharingSettingsSchema.partial(),
});
export const ShareSettingsSetResponseSchema = z.object({
  type: z.literal("share.settings.set.response"),
  payload: z.object({ ...outcome, settings: SharingSettingsSchema }),
});

export const ShareMoveCheckRequestSchema = z.object({
  type: z.literal("share.move.check.request"),
  ...request,
  agentId: z.string(),
  toServerId: z.string(),
});
export const ShareMoveCheckResponseSchema = z.object({
  type: z.literal("share.move.check.response"),
  payload: z.object({ ...outcome, check: MoveCheckSchema.nullable() }),
});

export const ShareMoveStartRequestSchema = z.object({
  type: z.literal("share.move.start.request"),
  ...request,
  agentId: z.string(),
  toServerId: z.string(),
});
export const ShareMoveStartResponseSchema = z.object({
  type: z.literal("share.move.start.response"),
  payload: z.object(outcome),
});

export const ShareCarryOnRequestSchema = z.object({
  type: z.literal("share.carry_on.request"),
  ...request,
  agentId: z.string(),
});
export const ShareCarryOnResponseSchema = z.object({
  type: z.literal("share.carry_on.response"),
  payload: z.object(outcome),
});

export const ShareVersionsGetRequestSchema = z.object({
  type: z.literal("share.versions.get.request"),
  ...request,
  agentId: z.string(),
});
export const ShareVersionsGetResponseSchema = z.object({
  type: z.literal("share.versions.get.response"),
  payload: z.object({ ...outcome, versions: JobVersionsSchema.nullable() }),
});

export const ShareVersionsChooseRequestSchema = z.object({
  type: z.literal("share.versions.choose.request"),
  ...request,
  agentId: z.string(),
  keep: z.enum(["here", "there"]),
});
export const ShareVersionsChooseResponseSchema = z.object({
  type: z.literal("share.versions.choose.response"),
  payload: z.object(outcome),
});
