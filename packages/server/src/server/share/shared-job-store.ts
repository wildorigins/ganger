import { readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { writePrivateFileAtomic } from "../private-files.js";
import { GitCopySchema } from "./job-git-copy.js";
import { PackedFileSchema, RelativePathSchema } from "./chunks.js";

export const AgentIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);

export const PeerSchema = z.object({ deviceId: z.string(), name: z.string() });
export type Peer = z.infer<typeof PeerSchema>;

/** What tells two versions of a job apart: its files and how far its chat goes. */
export const VersionSchema = z.object({
  at: z.string(),
  head: z.string(),
  tree: z.string(),
  /** How long the agent had worked by then. */
  workedMs: z.number(),
  chat: z.record(z.string(), z.string()),
});
export type Version = z.infer<typeof VersionSchema>;

/** Enough to tell which project it is on a PC that has it in another folder. */
export const ProjectIdentitySchema = z.object({
  name: z.string().max(200),
  key: z.string().nullable(),
  rootCommits: z.array(z.string()),
  remoteUrl: z.string().nullable(),
  /** Where it is under the home folder, so a new clone lands in the same place. */
  homePath: RelativePathSchema.nullable(),
});
export type ProjectIdentity = z.infer<typeof ProjectIdentitySchema>;

/** Everything about a job but its secrets and the bytes of its files. */
export const JobManifestSchema = z.object({
  version: z.literal(1),
  agentId: AgentIdSchema,
  epoch: z.number().int().nonnegative(),
  at: z.string(),
  from: PeerSchema,
  title: z.string().nullable(),
  working: z.boolean(),
  family: z.enum(["claude", "codex", "gemini"]),
  project: ProjectIdentitySchema,
  /** Folders the chat may name on the PC it comes from. */
  folders: z.object({ root: z.string(), project: z.string(), cwd: z.string() }),
  git: GitCopySchema,
  bundle: PackedFileSchema.nullable(),
  chat: z.array(PackedFileSchema),
  env: z.array(z.object({ path: RelativePathSchema, sha256: z.string() })),
  /** The agent's own record, without the parts that hold secrets. */
  agent: z.record(z.string(), z.unknown()),
  records: z.object({ run: z.unknown(), job: z.unknown() }),
});
export type JobManifest = z.infer<typeof JobManifestSchema>;

/** Sent over the link and kept in the keyring, never beside the copy. */
export const JobSecretsSchema = z.object({
  env: z.array(z.object({ path: RelativePathSchema, data: z.string() })),
  launchEnv: z.record(z.string(), z.string()).optional(),
  mcpServers: z.record(z.string(), z.unknown()).optional(),
});
export type JobSecrets = z.infer<typeof JobSecretsSchema>;

const StagedSchema = z.object({
  root: z.string(),
  cwd: z.string(),
  repo: z.string(),
  reused: z.boolean(),
});
export type Staged = z.infer<typeof StagedSchema>;

const SharedJobSchema = z.object({
  agentId: AgentIdSchema,
  /** Goes up each time the job changes hands. The higher one is the newer owner. */
  epoch: z.number().int().nonnegative(),
  state: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("here") }),
    /** Given to the other PC. `confirmed` once that PC says it has started it. */
    z.object({
      kind: z.literal("away"),
      peer: PeerSchema,
      moveId: z.string().nullable(),
      confirmed: z.boolean(),
    }),
    /** Rebuilt and checked here, but still the other PC's until it says so. */
    z.object({
      kind: z.literal("arriving"),
      peer: PeerSchema,
      moveId: z.string(),
      staged: StagedSchema,
      go: z.boolean(),
    }),
    /** Both PCs went on with it, and this version waits for the user to choose. */
    z.object({ kind: z.literal("held"), peer: PeerSchema }),
  ]),
  /** Carried on from a copy while the other PC was out of reach, so that PC may have more. */
  carriedOn: z.object({ peer: PeerSchema, base: VersionSchema }).nullable(),
  /** The other PC did have more; the user has not chosen yet. */
  rival: PeerSchema.nullable(),
  /** The folder this PC still has from before the job left, and what was in it. */
  left: z.object({ root: z.string(), cwd: z.string(), tree: z.string() }).nullable(),
});
export type SharedJob = z.infer<typeof SharedJobSchema>;

export function jobOnlyHere(agentId: string): SharedJob {
  return {
    agentId,
    epoch: 0,
    state: { kind: "here" },
    carriedOn: null,
    rival: null,
    left: null,
  };
}

/** Who has each job, on disk before anyone acts on it. */
export class SharedJobStore {
  private readonly jobs = new Map<string, SharedJob>();
  private readonly dir: string;

  constructor(gangerHome: string) {
    this.dir = path.join(gangerHome, "sharing", "jobs");
  }

  async load(): Promise<void> {
    for (const name of await readdir(this.dir).catch(() => [] as string[])) {
      if (!name.endsWith(".json")) continue;
      const job = SharedJobSchema.parse(
        JSON.parse(await readFile(path.join(this.dir, name), "utf8")),
      );
      this.jobs.set(job.agentId, job);
    }
  }

  /** False for a job that never left, and for one this PC only has a copy of. */
  has(agentId: string): boolean {
    return this.jobs.has(agentId);
  }

  get(agentId: string): SharedJob {
    return this.jobs.get(agentId) ?? jobOnlyHere(agentId);
  }

  all(): SharedJob[] {
    return [...this.jobs.values()];
  }

  async save(job: SharedJob): Promise<SharedJob> {
    const checked = SharedJobSchema.parse(job);
    await writePrivateFileAtomic(this.file(job.agentId), JSON.stringify(checked, null, 2));
    this.jobs.set(job.agentId, checked);
    return checked;
  }

  async forget(agentId: string): Promise<void> {
    await rm(this.file(agentId), { force: true });
    this.jobs.delete(agentId);
  }

  private file(agentId: string): string {
    return path.join(this.dir, `${AgentIdSchema.parse(agentId)}.json`);
  }
}
