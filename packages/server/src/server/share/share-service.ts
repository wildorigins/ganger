import { randomUUID } from "node:crypto";
import { access, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Logger } from "pino";
import { z } from "zod";
import { writePrivateFileAtomic } from "../private-files.js";
import { getSecretStore } from "../secret-store.js";
import { runGitCommand } from "../../utils/run-git-command.js";
import { takeFolderSnapshot } from "../jobs/job-checkpoints.js";
import { findChatFiles, placeChatFiles, type ChatFamily } from "./chat-files.js";
import {
  CHUNK_BYTES,
  ChunkStore,
  describeFile,
  readChunk,
  sha256,
  type PackedFile,
} from "./chunks.js";
import {
  attachBranch,
  checkGitCopy,
  identifyProject,
  JobCannotTravelError,
  listEnvFiles,
  listHaves,
  readBundle,
  readGitCopy,
  restoreGitCopy,
  writeBundle,
} from "./job-git-copy.js";
import { PeerLostError, type PeerChannel } from "./peer-channel.js";
import {
  AgentIdSchema,
  JobManifestSchema,
  JobSecretsSchema,
  SharedJobStore,
  type JobManifest,
  type JobSecrets,
  type Peer,
  type SharedJob,
  type Staged,
  VersionSchema,
  type Version,
} from "./shared-job-store.js";

export interface JobOnThisPc {
  agentId: string;
  title: string | null;
  family: ChatFamily | null;
  /** The provider's session, or null before the job's first turn. */
  sessionId: string | null;
  env?: NodeJS.ProcessEnv;
  root: string;
  cwd: string;
  projectRoot: string;
  projectName: string;
  projectKey: string | null;
  baseBranch: string | null;
  working: boolean;
  record: Record<string, unknown>;
  records: { run: unknown; job: unknown };
}

/** What the sharing needs from the rest of Ganger. */
export interface JobHost {
  find(agentId: string): Promise<JobOnThisPc>;
  /** Lets the step it is on finish, then closes the agent. True when it was working. */
  settle(agentId: string): Promise<boolean>;
  /** Opens the agent again, and has it go on if it was working. */
  resume(agentId: string, working: boolean): Promise<void>;
  /** The job is another PC's now: put this PC's agent away, as a version of its own or not. */
  retire(agentId: string, as: "moved" | "other-version"): Promise<void>;
  /** Why this PC can't run the job, in words for the user. */
  refusal(manifest: Pick<JobManifest, "agent" | "family">): Promise<string | null>;
  /** This PC's own clone of the project. */
  findProject(manifest: Pick<JobManifest, "project">): Promise<string | null>;
  /** Makes one from the commits that came with the job. */
  createProject(manifest: JobManifest, commits: string): Promise<string>;
  folderFor(manifest: JobManifest, projectRoot: string): Promise<string>;
  /** Makes the job this PC's own: its workspace, its records and its agent, not yet running. */
  adopt(input: { manifest: JobManifest; secrets: JobSecrets; staged: Staged }): Promise<void>;
  env(manifest: Pick<JobManifest, "agent">): NodeJS.ProcessEnv;
}

export type MovePhase = "finishing" | "copying" | "checking" | "starting";
export interface JobMove {
  agentId: string;
  peer: Peer;
  direction: "to" | "from";
  phase: MovePhase;
}

export interface JobCopy {
  agentId: string;
  at: string;
  from: Peer;
  epoch: number;
  title: string | null;
  provider: string;
  projectName: string;
  working: boolean;
}

const PeerStateSchema = z.object({
  jobs: z.array(
    z.object({
      agentId: z.string(),
      epoch: z.number(),
      kind: z.enum(["here", "away", "arriving", "held"]),
      moveId: z.string().nullable(),
      settled: z.boolean(),
      base: z.unknown().nullable(),
    }),
  ),
});
type PeerJob = z.infer<typeof PeerStateSchema>["jobs"][number];

const PackageRequestSchema = z.object({
  manifest: JobManifestSchema,
  secrets: JobSecretsSchema.optional(),
  moveId: z.string().nullable(),
});
const MoveSchema = z.object({ agentId: z.string(), moveId: z.string() });
const ProjectSchema = z.object({ manifest: JobManifestSchema, moving: z.boolean() });
const DropSchema = z.object({ agentId: AgentIdSchema });
const ResolveSchema = z.object({
  agentId: z.string(),
  keep: z.enum(["caller", "called"]),
  /** Null when nobody has chosen yet: the other PC only says it has a version too. */
  epoch: z.number().int().nonnegative().nullable(),
});

const PARALLEL_CHUNKS = 3;

export class JobBusyMovingError extends Error {
  constructor(message = "This job is already moving.") {
    super(message);
    this.name = "JobBusyMovingError";
  }
}

export interface ShareServiceOptions {
  /** A job is this PC's now and its agent is loaded, so the other PC can be sent a copy. */
  onTaken?(agentId: string): void;
  gangerHome: string;
  host: JobHost;
  channel: PeerChannel;
  self: () => Peer;
  /** Linked PCs that can be reached now. */
  reachable: () => Peer[];
  /** False keeps files such as `.env` on this PC. */
  sendsSecrets?: () => boolean;
  logger: Logger;
  now?: () => Date;
}

/**
 * Moves jobs between linked PCs and keeps a copy of each on the other one. A job belongs to one PC
 * at a time: the owner writes down that it gave the job away before the other one may start it.
 */
export class ShareService {
  readonly store: SharedJobStore;
  private readonly moves = new Map<string, JobMove>();
  private readonly queues = new Map<string, Promise<unknown>>();
  private readonly copies = new Map<string, JobCopy>();
  /** When this PC's own jobs were last copied, by job and then by device. */
  private readonly sent = new Map<string, Map<string, string>>();
  private readonly listeners = new Set<() => void>();
  private readonly copying = new Set<string>();
  private readonly dir: string;
  private readonly now: () => Date;

  constructor(private readonly options: ShareServiceOptions) {
    this.dir = path.join(options.gangerHome, "sharing");
    this.store = new SharedJobStore(options.gangerHome);
    this.now = options.now ?? (() => new Date());
    const { channel } = options;
    channel.handle("project", (device, body) => this.onProject(device, body));
    channel.handle("missing", (_device, body) => this.onMissing(body));
    channel.handle("chunk", async (_device, body) => {
      const { name, data } = body as { name: string; data: Buffer };
      const [agentId = "", sha = ""] = name.split("/");
      await this.chunksOf(agentId).put(sha, data);
    });
    channel.handle("copy", (device, body) => this.onCopy(device, body));
    channel.handle("stage", (device, body) => this.onStage(device, body));
    channel.handle("start", (_device, body) => this.onStart(body));
    channel.handle("discard", (_device, body) => this.onDiscard(body));
    channel.handle("drop", (device, body) => this.onDrop(device, body));
    channel.handle("states", async () => this.describeJobs());
    channel.handle("resolve", (device, body) => this.onResolve(device, body));
  }

  private chunksOf(agentId: string): ChunkStore {
    return new ChunkStore(path.join(this.dir, "chunks", AgentIdSchema.parse(agentId)));
  }

  async start(): Promise<void> {
    await this.store.load();
    const names = await readdir(path.join(this.dir, "copies")).catch(() => [] as string[]);
    for (const agentId of names) {
      const manifest = await this.readCopy(agentId);
      if (manifest) this.copies.set(agentId, summariseCopy(manifest));
    }
    for (const job of this.store.all()) {
      // The other PC had said go when this one stopped.
      if (job.state.kind === "arriving" && job.state.go) {
        const { agentId } = job;
        void this.inTurn(agentId, () => this.finishArrival(agentId)).catch((error: unknown) =>
          this.options.logger.warn({ err: error, agentId }, "Could not finish taking a job in"),
        );
      }
    }
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private changed(): void {
    for (const listener of this.listeners) listener();
  }

  /** Why this PC may not write to a job's chat, or null when it may. */
  readonly writeRefusal = (agentId: string): string | null => {
    const move = this.moves.get(agentId);
    if (move) return `This job is moving ${move.direction} ${move.peer.name}.`;
    const { state } = this.store.get(agentId);
    switch (state.kind) {
      case "here":
        return null;
      case "away":
        return `This job runs on ${state.peer.name} now.`;
      case "arriving":
        return `This job is still ${state.peer.name}'s.`;
      case "held":
        return `There are two versions of this job. Choose which one to keep first.`;
    }
  };

  listMoves(): JobMove[] {
    return [...this.moves.values()];
  }

  listCopies(): JobCopy[] {
    return [...this.copies.values()].filter(({ agentId, epoch }) => {
      if (!this.store.has(agentId)) return true;
      const job = this.store.get(agentId);
      return job.state.kind !== "here" || job.epoch < epoch;
    });
  }

  copiedJobs(): string[] {
    return [...this.sent.keys()];
  }

  /** Whether the other PC would take a job, before anything is moved. */
  async askPeer(agentId: string, peer: Peer): Promise<void> {
    const { manifest } = await this.describe(agentId, false);
    await this.options.channel.call(peer.deviceId, "project", { manifest, moving: true });
  }

  /** Where the two versions of a job were last the same. */
  async split(agentId: string): Promise<{ peer: Peer; base: Version }> {
    const job = this.store.get(agentId);
    if (job.carriedOn) return job.carriedOn;
    if (job.state.kind !== "held") throw new Error("There is only one version of this job.");
    const { peer } = job.state;
    const theirs = PeerStateSchema.parse(
      await this.options.channel.call(peer.deviceId, "states", {}),
    ).jobs.find((entry) => entry.agentId === agentId);
    return { peer, base: VersionSchema.parse(theirs?.base) };
  }

  lastSent(agentId: string): ReadonlyMap<string, string> {
    return this.sent.get(agentId) ?? new Map();
  }

  // Leaving this PC

  async move(agentId: string, peer: Peer): Promise<void> {
    if (this.moves.has(agentId)) throw new JobBusyMovingError();
    this.setMove({ agentId, peer, direction: "to", phase: "finishing" });
    try {
      await this.inTurn(agentId, () => this.moveNow(agentId, peer));
    } finally {
      this.moves.delete(agentId);
      this.changed();
    }
  }

  private async moveNow(agentId: string, peer: Peer): Promise<void> {
    const { host, channel } = this.options;
    const job = this.store.get(agentId);
    if (job.state.kind !== "here") throw new Error("This job isn't on this PC.");
    if (job.rival) throw new Error("Choose which version of this job to keep first.");
    // Everything that can refuse does so before the agent is interrupted.
    const early = await this.describe(agentId, false);
    await channel.call(peer.deviceId, "project", { manifest: early.manifest, moving: true });

    const moveId = randomUUID();
    const working = await host.settle(agentId);
    try {
      this.setMove({ agentId, peer, direction: "to", phase: "copying" });
      const packed = await this.describe(agentId, true);
      packed.manifest.working = working;
      packed.manifest.epoch = job.epoch + 1;
      await this.transfer(peer, packed);
      this.setMove({ agentId, peer, direction: "to", phase: "checking" });
      await channel.call(peer.deviceId, "stage", {
        manifest: packed.manifest,
        secrets: packed.secrets,
        moveId,
      });
      // Nothing here changed while it was on its way.
      await checkGitCopy({ root: packed.job.root, agentId, copy: packed.manifest.git });
      // From here on the job is the other PC's, whatever happens to the link.
      await this.store.save({
        agentId,
        epoch: job.epoch + 1,
        state: { kind: "away", peer, moveId, confirmed: false },
        carriedOn: null,
        rival: null,
        // The user's own checkout is never built over, even when the job worked right in it.
        left:
          packed.job.root === packed.job.projectRoot
            ? null
            : { root: packed.job.root, cwd: packed.job.cwd, tree: packed.manifest.git.tree },
      });
    } catch (error) {
      await channel.call(peer.deviceId, "discard", { agentId, moveId }).catch(() => undefined);
      this.moves.delete(agentId);
      await host.resume(agentId, working);
      throw error;
    }
    this.setMove({ agentId, peer, direction: "to", phase: "starting" });
    await host.retire(agentId, "moved").catch((error: unknown) => {
      this.options.logger.warn({ err: error, agentId }, "Could not put a moved job away");
    });
    await this.confirmStart(agentId).catch((error: unknown) => {
      // The link will be back; `meet` says go again then.
      if (!(error instanceof PeerLostError)) throw error;
    });
  }

  private async confirmStart(agentId: string): Promise<void> {
    const job = this.store.get(agentId);
    if (job.state.kind !== "away" || job.state.confirmed || !job.state.moveId) return;
    const { peer, moveId } = job.state;
    await this.options.channel.call(peer.deviceId, "start", { agentId, moveId });
    await this.store.save({ ...job, state: { ...job.state, confirmed: true } });
    this.changed();
  }

  /** Sends the job as it is now, so the other PC could carry on with it if this one goes off. */
  copyTo(agentId: string, peer: Peer): Promise<void> {
    const key = `${agentId}:${peer.deviceId}`;
    // One waiting copy is enough: it will take the job as it is when its turn comes.
    if (this.copying.has(key)) return Promise.resolve();
    this.copying.add(key);
    return this.inTurn(agentId, async () => {
      this.copying.delete(key);
      const job = this.store.get(agentId);
      if (job.state.kind !== "here" || this.moves.has(agentId)) return;
      const packed = await this.describe(agentId, false);
      packed.manifest.epoch = job.epoch;
      await this.transfer(peer, packed);
      await this.options.channel.call(peer.deviceId, "copy", {
        manifest: packed.manifest,
        secrets: packed.secrets,
        moveId: null,
      });
      const sent = this.sent.get(agentId) ?? new Map<string, string>();
      sent.set(peer.deviceId, packed.manifest.at);
      this.sent.set(agentId, sent);
      this.changed();
    }).finally(() => this.copying.delete(key));
  }

  /** The job is finished or gone, so nobody will want its copy. */
  async dropCopies(agentId: string, peers: readonly Peer[]): Promise<void> {
    if (this.store.get(agentId).state.kind !== "here") return;
    this.sent.delete(agentId);
    for (const peer of peers) {
      await this.options.channel
        .call(peer.deviceId, "drop", { agentId })
        .catch((error: unknown) =>
          this.options.logger.warn({ err: error, agentId }, "Could not drop a finished job's copy"),
        );
    }
  }

  private async onDrop(deviceId: string, body: unknown): Promise<void> {
    const { agentId } = DropSchema.parse(body);
    if (this.copies.get(agentId)?.from.deviceId !== deviceId) return;
    await this.withCopy(agentId, async () => {
      if (this.store.has(agentId) && this.store.get(agentId).state.kind !== "away") return;
      getSecretStore().delete(secretAccount(agentId));
      await rm(this.copyDir(agentId), { recursive: true, force: true });
      this.copies.delete(agentId);
    });
    this.changed();
  }

  private async describe(agentId: string, settled: boolean) {
    const job = await this.options.host.find(agentId);
    if (!job.family) {
      throw new JobCannotTravelError(
        "This agent keeps its chats where another PC can't open them, so the job can't move.",
      );
    }
    if (!job.sessionId) {
      throw new JobCannotTravelError("This job hasn't started yet. Move it after its first step.");
    }
    const git = await readGitCopy({ root: job.root, agentId, baseBranch: job.baseBranch });
    const location = {
      cwd: job.cwd,
      sessionId: job.sessionId,
      ...(job.env ? { env: job.env } : {}),
    };
    const found = await findChatFiles(job.family, location);
    const chat = await Promise.all(
      found.map((file) => describeFile(file.file, file.name, file.size)),
    );
    const sources = new Map(found.map((file) => [file.name, file.file]));
    const env = await Promise.all(
      (this.options.sendsSecrets?.() === false ? [] : await listEnvFiles(job.root)).map(
        async (name) => ({
          path: name,
          data: await readFile(path.join(job.root, name)),
        }),
      ),
    );
    const { launchEnv, config, ...agent } = job.record as {
      launchEnv?: Record<string, string>;
      config?: Record<string, unknown> & { mcpServers?: Record<string, unknown> };
    };
    const { mcpServers, ...plainConfig } = config ?? {};
    const manifest: JobManifest = {
      version: 1,
      agentId,
      epoch: 0,
      at: this.now().toISOString(),
      from: this.options.self(),
      title: job.title,
      working: job.working && !settled,
      family: job.family,
      project: await identifyProject({
        root: job.projectRoot,
        name: job.projectName,
        key: job.projectKey,
      }),
      folders: { root: job.root, project: job.projectRoot, cwd: job.cwd },
      git,
      bundle: null,
      chat,
      env: env.map((file) => ({ path: file.path, sha256: sha256(file.data) })),
      agent: { ...agent, ...(config ? { config: plainConfig } : {}) },
      records: job.records,
    };
    const secrets: JobSecrets = {
      env: env.map((file) => ({ path: file.path, data: file.data.toString("base64") })),
      ...(launchEnv ? { launchEnv: withoutSignIns(launchEnv) } : {}),
      ...(mcpServers ? { mcpServers } : {}),
    };
    return { job, manifest, secrets, sources };
  }

  private async transfer(
    peer: Peer,
    packed: { job: JobOnThisPc; manifest: JobManifest; sources: Map<string, string> },
  ): Promise<void> {
    const { channel } = this.options;
    const { manifest } = packed;
    const { haves } = await channel.call<{ haves: string[] }>(peer.deviceId, "project", {
      manifest,
      moving: false,
    });
    const file = path.join(this.dir, "out", `${manifest.agentId}-${randomUUID()}.bundle`);
    try {
      const wrote = await writeBundle({
        root: packed.job.root,
        agentId: manifest.agentId,
        copy: manifest.git,
        haves,
        file,
      });
      const files: Array<{ described: PackedFile; file: string }> = manifest.chat.map((chat) => ({
        described: chat,
        file: packed.sources.get(chat.path)!,
      }));
      if (wrote) {
        manifest.bundle = await describeFile(file, "repo.bundle");
        files.push({ described: manifest.bundle, file });
      }
      const wanted = new Set(
        await channel.call<string[]>(peer.deviceId, "missing", {
          agentId: manifest.agentId,
          files: files.map((entry) => entry.described),
        }),
      );
      const queue = files.flatMap((entry) =>
        entry.described.chunks.map((sha, index) => ({ sha, index, file: entry.file, entry })),
      );
      const send = async () => {
        for (let next = queue.shift(); next; next = queue.shift()) {
          if (!wanted.delete(next.sha)) continue;
          const rest = next.entry.described.size - next.index * CHUNK_BYTES;
          const data = (await readChunk(next.file, next.index)).subarray(0, rest);
          await channel.call(peer.deviceId, `chunk/${manifest.agentId}/${next.sha}`, data);
        }
      };
      await Promise.all(Array.from({ length: PARALLEL_CHUNKS }, send));
    } finally {
      await rm(file, { force: true });
    }
  }

  // Coming to this PC

  private async onProject(deviceId: string, body: unknown) {
    const { manifest, moving } = ProjectSchema.parse(body);
    const { host } = this.options;
    const { state } = this.store.get(manifest.agentId);
    if (moving && state.kind === "here" && (await this.isOurs(manifest.agentId))) {
      throw new Error("This job is already on that PC.");
    }
    if (moving) {
      const refusal = await host.refusal(manifest);
      if (refusal) throw new JobCannotTravelError(refusal);
    }
    const repo = await this.repoFor(manifest, false);
    return { haves: repo ? await listHaves(repo) : [], deviceId };
  }

  private async isOurs(agentId: string): Promise<boolean> {
    return this.options.host.find(agentId).then(
      () => true,
      () => false,
    );
  }

  private async onMissing(body: unknown): Promise<string[]> {
    const { agentId, files } = z
      .object({ agentId: z.string(), files: JobManifestSchema.shape.chat })
      .parse(body);
    const chunks = this.chunksOf(agentId);
    const missing = await chunks.missing(files);
    const earlier = await this.readCopy(agentId);
    if (earlier && missing.length > 0) {
      await chunks.seed(earlier.chat, this.copyDir(agentId, "chat"), new Set(missing));
      return chunks.missing(files);
    }
    return missing;
  }

  private async onCopy(deviceId: string, body: unknown): Promise<void> {
    const { manifest, secrets } = PackageRequestSchema.parse(body);
    if (manifest.from.deviceId !== deviceId) throw new Error("That copy isn't this PC's to send.");
    await this.withCopy(manifest.agentId, async () => {
      const job = this.store.get(manifest.agentId);
      if (job.epoch > manifest.epoch || job.state.kind === "arriving") return;
      await this.keepCopy(manifest, secrets);
    });
    this.changed();
  }

  private async onStage(deviceId: string, body: unknown): Promise<void> {
    const { manifest, secrets, moveId } = PackageRequestSchema.parse(body);
    if (manifest.from.deviceId !== deviceId || !moveId) throw new Error("That move isn't valid.");
    const { agentId, from: peer } = manifest;
    this.setMove({ agentId, peer, direction: "from", phase: "checking" });
    try {
      await this.inTurn(agentId, async () => {
        const job = this.store.get(agentId);
        if (job.state.kind === "arriving") await this.dropStaged(job);
        if (job.epoch >= manifest.epoch) throw new Error("This PC has a newer version of the job.");
        await this.withCopy(agentId, async () => {
          await this.keepCopy(manifest, secrets);
          const staged = await this.build(manifest, secrets ?? { env: [] }, job);
          await this.store.save({
            ...job,
            agentId,
            state: { kind: "arriving", peer, moveId, staged, go: false },
          });
        });
      });
    } finally {
      this.moves.delete(agentId);
      this.changed();
    }
  }

  private async onStart(body: unknown): Promise<void> {
    const { agentId, moveId } = MoveSchema.parse(body);
    await this.inTurn(agentId, async () => {
      const job = this.store.get(agentId);
      if (job.state.kind === "here") return;
      if (job.state.kind !== "arriving" || job.state.moveId !== moveId) {
        throw new Error("That move is no longer here.");
      }
      // On disk first: a restart from here on finishes the arrival instead of undoing it.
      await this.store.save({ ...job, state: { ...job.state, go: true } });
      await this.finishArrival(agentId);
    });
  }

  private async finishArrival(agentId: string): Promise<void> {
    const job = this.store.get(agentId);
    if (job.state.kind !== "arriving") return;
    const manifest = await this.requireCopy(agentId);
    const { peer, staged } = job.state;
    this.setMove({ agentId, peer, direction: "from", phase: "starting" });
    try {
      await this.takeOver(manifest, staged);
      await this.store.save({
        agentId,
        epoch: manifest.epoch,
        state: { kind: "here" },
        carriedOn: null,
        rival: null,
        left: null,
      });
    } finally {
      this.moves.delete(agentId);
      this.changed();
    }
    await this.resumeArrived(agentId, manifest.working);
  }

  /** The job is this PC's by now, so an agent that won't start is a job that needs the user. */
  private async resumeArrived(agentId: string, working: boolean): Promise<void> {
    await this.options.host.resume(agentId, working).catch((error: unknown) => {
      this.options.logger.warn({ err: error, agentId }, "A job arrived but its agent didn't start");
    });
    this.options.onTaken?.(agentId);
  }

  private async onDiscard(body: unknown): Promise<void> {
    const { agentId, moveId } = MoveSchema.parse(body);
    await this.inTurn(agentId, async () => {
      const job = this.store.get(agentId);
      if (job.state.kind !== "arriving" || job.state.moveId !== moveId || job.state.go) return;
      await this.dropStaged(job);
    });
    this.changed();
  }

  private async dropStaged(job: SharedJob): Promise<void> {
    if (job.state.kind !== "arriving") return;
    const { staged, peer } = job.state;
    if (!staged.reused) await removeWorktree(staged);
    if (job.epoch === 0 && !job.left) {
      await this.store.forget(job.agentId);
      return;
    }
    await this.store.save({
      ...job,
      state: { kind: "away", peer, moveId: null, confirmed: true },
    });
  }

  private async keepCopy(manifest: JobManifest, secrets: JobSecrets | undefined): Promise<void> {
    const { agentId } = manifest;
    const next = path.join(this.dir, "copies", `.${agentId}-${randomUUID()}`);
    const repo = (await this.repoFor(manifest, true))!;
    const chunks = this.chunksOf(agentId);
    try {
      let bundle: string | null = null;
      if (manifest.bundle) {
        bundle = path.join(next, "repo.bundle");
        await chunks.assemble(manifest.bundle, bundle);
      }
      await readBundle({ repo, agentId, copy: manifest.git, file: bundle });
      if (bundle) await rm(bundle, { force: true });
      for (const file of manifest.chat) {
        await chunks.assemble(file, path.join(next, "chat", file.path));
      }
      for (const file of secrets?.env ?? []) {
        const expected = manifest.env.find((entry) => entry.path === file.path)?.sha256;
        if (sha256(Buffer.from(file.data, "base64")) !== expected) {
          throw new Error(`${file.path} arrived damaged.`);
        }
      }
      await writePrivateFileAtomic(path.join(next, "job.json"), JSON.stringify(manifest));
      await this.keepSecrets(agentId, secrets ?? { env: [] }, next);
      const current = this.copyDir(agentId);
      await rm(current, { recursive: true, force: true });
      await rename(next, current);
    } catch (error) {
      await rm(next, { recursive: true, force: true });
      throw error;
    }
    this.copies.set(agentId, summariseCopy(manifest));
    await chunks.clear();
  }

  private async keepSecrets(agentId: string, secrets: JobSecrets, dir: string): Promise<void> {
    const text = JSON.stringify(secrets);
    if (getSecretStore().set(secretAccount(agentId), text)) return;
    // The same place API keys go on a PC without a keyring: a file only the user can read.
    await writePrivateFileAtomic(path.join(dir, "secrets.json"), text);
  }

  private async readSecrets(agentId: string): Promise<JobSecrets> {
    const text =
      getSecretStore().get(secretAccount(agentId)) ??
      (await readFile(this.copyDir(agentId, "secrets.json"), "utf8").catch(() => null));
    if (!text) throw new Error("The job's settings files are missing from the copy.");
    return JobSecretsSchema.parse(JSON.parse(text));
  }

  /** Rebuilds the job from the copy beside everything else on this PC, and checks it. */
  private async build(manifest: JobManifest, secrets: JobSecrets, job: SharedJob): Promise<Staged> {
    const { host } = this.options;
    const { agentId } = manifest;
    const repo =
      (await host.findProject(manifest)) ??
      (await host.createProject(manifest, (await this.repoFor(manifest, true))!));
    const old = job.left;
    const reused = old !== null && (await this.isUntouched(agentId, old));
    const root = reused ? old.root : await host.folderFor(manifest, repo);
    const inside = path.relative(manifest.folders.root, manifest.folders.cwd);
    if (inside.startsWith("..") || path.isAbsolute(inside)) throw new Error("Not a valid job.");
    const staged: Staged = { root, cwd: path.join(root, inside), repo, reused };
    try {
      await readBundle({ repo, agentId, copy: manifest.git, file: null });
      await restoreGitCopy({ repo, root, agentId, copy: manifest.git, reuse: reused });
      for (const file of secrets.env) {
        await writePrivateFileAtomic(path.join(root, file.path), Buffer.from(file.data, "base64"));
      }
      for (const file of manifest.env) {
        const data = await readFile(path.join(root, file.path));
        if (sha256(data) !== file.sha256) throw new Error(`${file.path} doesn't match.`);
      }
    } catch (error) {
      if (!reused) await removeWorktree(staged);
      throw error;
    }
    return staged;
  }

  private async isUntouched(agentId: string, left: NonNullable<SharedJob["left"]>) {
    if (!(await exists(left.root))) return false;
    const now = await takeFolderSnapshot({
      cwd: left.root,
      agentId,
      checkpointId: "left",
    }).catch(() => null);
    return now?.tree === left.tree;
  }

  private async takeOver(manifest: JobManifest, staged: Staged): Promise<void> {
    const { host } = this.options;
    const { agentId, folders } = manifest;
    await attachBranch({
      root: staged.root,
      branch: manifest.git.branch,
      head: manifest.git.head,
    });
    const sessionId = readSessionId(manifest.agent);
    await placeChatFiles(manifest.family, {
      cwd: staged.cwd,
      sessionId,
      env: host.env(manifest),
      from: this.copyDir(agentId, "chat"),
      names: manifest.chat.map((file) => file.path),
      moves: [
        { from: folders.root, to: staged.root },
        { from: folders.project, to: staged.repo },
      ],
    });
    await host.adopt({ manifest, secrets: await this.readSecrets(agentId), staged });
  }

  // When a PC is out of reach

  /** Goes on from the last copy, or from what this PC gave away if the other one never took it. */
  async carryOn(agentId: string): Promise<void> {
    if (this.moves.has(agentId)) throw new JobBusyMovingError();
    const copy = await this.readCopy(agentId);
    const known = this.store.get(agentId);
    const from =
      known.state.kind === "away" || known.state.kind === "arriving"
        ? known.state.peer
        : copy?.from;
    if (!from) throw new Error("There is no copy of this job on this PC.");
    if (this.options.reachable().some((peer) => peer.deviceId === from.deviceId)) {
      throw new Error(`${from.name} is on. Bring the job here from there instead.`);
    }
    this.setMove({ agentId, peer: from, direction: "from", phase: "copying" });
    let working = false;
    try {
      await this.inTurn(agentId, async () => {
        const job = this.store.get(agentId);
        if (job.state.kind === "arriving") await this.dropStaged(job);
        const current = this.store.get(agentId);
        // What went to the other PC is here too, so a copy older than that is no use.
        if (!copy || (current.state.kind === "away" && copy.epoch < current.epoch)) {
          throw new Error(`There is no copy from ${from.name} yet.`);
        }
        await this.withCopy(agentId, async () => {
          const staged = await this.build(copy, await this.readSecrets(agentId), current);
          this.setMove({ agentId, peer: from, direction: "from", phase: "checking" });
          await this.takeOver(copy, staged);
        });
        await this.store.save({
          agentId,
          epoch: Math.max(copy.epoch, current.epoch) + 1,
          state: { kind: "here" },
          carriedOn: { peer: from, base: versionOf(copy) },
          rival: null,
          left: null,
        });
        working = copy.working;
      });
    } finally {
      this.moves.delete(agentId);
      this.changed();
    }
    await this.resumeArrived(agentId, working);
  }

  /** Takes back a job the other PC was given and never said it started. */
  async takeBack(agentId: string): Promise<void> {
    await this.inTurn(agentId, async () => {
      const job = this.store.get(agentId);
      if (job.state.kind !== "away" || job.state.confirmed) {
        throw new Error("This job is no longer here to take back.");
      }
      const { peer } = job.state;
      if (this.options.reachable().some((entry) => entry.deviceId === peer.deviceId)) {
        throw new Error(`${peer.name} is on. Bring the job here from there instead.`);
      }
      const packed = await this.describe(agentId, true);
      await this.store.save({
        ...job,
        epoch: job.epoch + 1,
        state: { kind: "here" },
        // That PC may have started it just as the link dropped.
        carriedOn: { peer, base: versionOf(packed.manifest) },
        left: null,
      });
    });
    this.changed();
    await this.resumeArrived(agentId, true);
  }

  /** The two PCs can see each other: finish what the link cut short and compare who has what. */
  async meet(peer: Peer): Promise<void> {
    const { channel } = this.options;
    const theirs = PeerStateSchema.parse(await channel.call(peer.deviceId, "states", {})).jobs;
    const byId = new Map(theirs.map((job) => [job.agentId, job]));
    for (const job of this.store.all()) {
      const other = byId.get(job.agentId);
      byId.delete(job.agentId);
      await this.reconcile(peer, job.agentId, other ?? null).catch((error: unknown) => {
        this.options.logger.warn({ err: error, agentId: job.agentId }, "Could not settle a job");
      });
    }
    for (const other of byId.values()) {
      if (other.kind !== "here") continue;
      await this.reconcile(peer, other.agentId, other).catch((error: unknown) => {
        this.options.logger.warn({ err: error, agentId: other.agentId }, "Could not settle a job");
      });
    }
    this.changed();
  }

  private async reconcile(peer: Peer, agentId: string, other: PeerJob | null): Promise<void> {
    if (this.moves.has(agentId)) return;
    const job = this.store.get(agentId);
    const { state } = job;
    const between =
      state.kind === "here"
        ? job.carriedOn?.peer.deviceId === peer.deviceId
        : state.peer.deviceId === peer.deviceId;
    if (between && (await this.finishWith(peer, job, other))) return;
    if (other?.kind !== "here" || other.epoch <= job.epoch) return;
    if (state.kind === "here" && (await this.isOurs(agentId))) {
      await this.yieldTo(peer, agentId, other);
    } else if (state.kind === "held" && other.settled) {
      await this.giveUp(peer, agentId, other.epoch);
    }
  }

  /** What these two PCs were in the middle of when the link went. True when that was all. */
  private async finishWith(peer: Peer, job: SharedJob, other: PeerJob | null): Promise<boolean> {
    const { agentId, state } = job;
    switch (state.kind) {
      case "away":
        if (state.confirmed) return false;
        await this.inTurn(agentId, () => this.confirmStart(agentId));
        return true;
      case "arriving": {
        if (state.go) return true;
        const given = other?.kind === "away" && other.moveId === state.moveId;
        if (!given) await this.onDiscard({ agentId, moveId: state.moveId });
        return true;
      }
      case "here":
        // This PC's answer may have been lost with the link; the other PC wrote it down.
        if (other?.kind === "away") await this.settleOn(peer, agentId, true, job.epoch);
        if (other?.kind === "held" && !job.rival) await this.markRival(peer, agentId);
        return true;
      default:
        return false;
    }
  }

  /** The other PC carried on with this job while this one was away. */
  private async yieldTo(peer: Peer, agentId: string, other: PeerJob): Promise<void> {
    if (other.settled) return this.giveUp(peer, agentId, other.epoch);
    const working = await this.options.host.settle(agentId);
    await this.inTurn(agentId, async () => {
      const mine = await this.describeVersion(agentId);
      if (!working && sameVersion(mine, other.base as Version | null)) {
        await this.giveUpNow(peer, agentId, other.epoch, "moved");
        return;
      }
      await this.store.save({ ...this.store.get(agentId), state: { kind: "held", peer } });
    });
    this.changed();
    const held = this.store.get(agentId).state.kind === "held";
    await this.options.channel.call(peer.deviceId, "resolve", {
      agentId,
      keep: "called",
      epoch: held ? null : other.epoch,
    });
  }

  private giveUp(peer: Peer, agentId: string, epoch: number): Promise<void> {
    return this.inTurn(agentId, () => this.giveUpNow(peer, agentId, epoch, "other-version"));
  }

  private async giveUpNow(
    peer: Peer,
    agentId: string,
    epoch: number,
    as: "moved" | "other-version",
  ): Promise<void> {
    const job = await this.options.host.find(agentId).catch(() => null);
    await this.store.save({
      agentId,
      epoch,
      state: { kind: "away", peer, moveId: null, confirmed: true },
      carriedOn: null,
      rival: null,
      left: null,
    });
    if (job) await this.options.host.retire(agentId, as);
    this.changed();
  }

  /** Keeps one of two versions. The other stays in Jobs on the PC it is on. */
  async choose(agentId: string, keep: "here" | "there"): Promise<void> {
    const job = this.store.get(agentId);
    const peer = job.state.kind === "held" ? job.state.peer : job.rival;
    if (!peer) throw new Error("There is only one version of this job.");
    const theirs = PeerStateSchema.parse(
      await this.options.channel.call(peer.deviceId, "states", {}),
    ).jobs.find((entry) => entry.agentId === agentId);
    const epoch = Math.max(job.epoch, theirs?.epoch ?? 0) + 1;
    // The other PC settles first; if the link drops after that, `meet` settles this one.
    await this.options.channel.call(peer.deviceId, "resolve", {
      agentId,
      keep: keep === "here" ? "caller" : "called",
      epoch,
    });
    await this.settleOn(peer, agentId, keep === "here", epoch);
  }

  private async onResolve(deviceId: string, body: unknown): Promise<void> {
    const { agentId, keep, epoch } = ResolveSchema.parse(body);
    const peer = this.options.reachable().find((entry) => entry.deviceId === deviceId);
    if (!peer) throw new Error("That PC isn't linked.");
    if (epoch === null) {
      await this.markRival(peer, agentId);
      return;
    }
    await this.settleOn(peer, agentId, keep === "called", epoch);
  }

  private async markRival(peer: Peer, agentId: string): Promise<void> {
    await this.inTurn(agentId, () => this.store.save({ ...this.store.get(agentId), rival: peer }));
    this.changed();
  }

  private async settleOn(peer: Peer, agentId: string, mine: boolean, epoch: number) {
    if (!mine) {
      if (this.store.get(agentId).state.kind === "here") await this.options.host.settle(agentId);
      await this.giveUp(peer, agentId, epoch);
      return;
    }
    const wasHeld = this.store.get(agentId).state.kind === "held";
    await this.inTurn(agentId, () =>
      this.store.save({
        agentId,
        epoch,
        state: { kind: "here" },
        carriedOn: null,
        rival: null,
        left: null,
      }),
    );
    this.changed();
    if (wasHeld) await this.resumeArrived(agentId, false);
  }

  async describeVersion(agentId: string): Promise<Version> {
    return versionOf((await this.describe(agentId, true)).manifest);
  }

  private describeJobs(): z.infer<typeof PeerStateSchema> {
    return {
      jobs: this.store.all().map((job) => ({
        agentId: job.agentId,
        epoch: job.epoch,
        kind: job.state.kind,
        moveId: "moveId" in job.state ? job.state.moveId : null,
        settled: job.carriedOn === null,
        base: job.carriedOn?.base ?? null,
      })),
    };
  }

  // Files

  private copyDir(agentId: string, ...inside: string[]): string {
    return path.join(this.dir, "copies", agentId, ...inside);
  }

  private async readCopy(agentId: string): Promise<JobManifest | null> {
    try {
      return JobManifestSchema.parse(
        JSON.parse(await readFile(this.copyDir(agentId, "job.json"), "utf8")),
      );
    } catch {
      return null;
    }
  }

  private async requireCopy(agentId: string): Promise<JobManifest> {
    const manifest = await this.readCopy(agentId);
    if (!manifest) throw new Error("The copy of this job is gone.");
    return manifest;
  }

  /** The project's own clone, or a store of its commits until the project is needed here. */
  private async repoFor(manifest: JobManifest, create: boolean): Promise<string | null> {
    const project = await this.options.host.findProject(manifest);
    if (project) return project;
    const first = manifest.project.rootCommits[0];
    if (!first || !/^[0-9a-f]+$/.test(first)) return null;
    const dir = path.join(this.dir, "projects", `${first}.git`);
    if (await exists(dir)) return dir;
    if (!create) return null;
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await runGitCommand(["init", "--quiet", "--bare", "."], { cwd: dir });
    // Remote names are for the user's own clone; this one never talks to a server.
    await writeFile(path.join(dir, "description"), `${manifest.project.name}\n`);
    return dir;
  }

  private setMove(move: JobMove): void {
    this.moves.set(move.agentId, move);
    this.changed();
  }

  /**
   * The other PC's copy of a job has a turn of its own. A PC holds the job's turn while it sends a
   * copy, so two PCs sending each other theirs would otherwise both wait for ever.
   */
  private withCopy<T>(agentId: string, run: () => Promise<T>): Promise<T> {
    return this.inTurn(`copy/${agentId}`, run);
  }

  private inTurn<T>(agentId: string, run: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(agentId) ?? Promise.resolve();
    const next = previous.then(run, run);
    const settled = next.catch(() => undefined);
    this.queues.set(agentId, settled);
    void settled.finally(() => {
      if (this.queues.get(agentId) === settled) this.queues.delete(agentId);
    });
    return next;
  }
}

function secretAccount(agentId: string): string {
  return `job-copy/${agentId}`;
}

/** Signing in happens once on each PC; a sign-in in the agent's environment stays where it is. */
const SIGN_IN_ENV = /(_API_KEY|_AUTH_TOKEN|_OAUTH_TOKEN|_ACCESS_TOKEN)$/;

function withoutSignIns(env: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !SIGN_IN_ENV.test(name)));
}

function readSessionId(agent: Record<string, unknown>): string {
  return z.object({ persistence: z.object({ sessionId: z.string() }) }).parse(agent).persistence
    .sessionId;
}

function versionOf(manifest: JobManifest): Version {
  return {
    at: manifest.at,
    head: manifest.git.head,
    tree: manifest.git.tree,
    workedMs: readWorkedMs(manifest.records.run),
    chat: Object.fromEntries(manifest.chat.map((file) => [file.path, file.sha256])),
  };
}

function readWorkedMs(run: unknown): number {
  const parsed = z.object({ runningMs: z.number() }).safeParse(run);
  return parsed.success ? parsed.data.runningMs : 0;
}

function sameVersion(a: Version, b: Version | null): boolean {
  if (!b || a.head !== b.head || a.tree !== b.tree) return false;
  const names = new Set([...Object.keys(a.chat), ...Object.keys(b.chat)]);
  return [...names].every((name) => a.chat[name] === b.chat[name]);
}

function summariseCopy(manifest: JobManifest): JobCopy {
  return {
    agentId: manifest.agentId,
    at: manifest.at,
    from: manifest.from,
    epoch: manifest.epoch,
    title: manifest.title,
    provider: String(manifest.agent.provider ?? manifest.family),
    projectName: manifest.project.name,
    working: manifest.working,
  };
}

function exists(file: string): Promise<boolean> {
  return access(file).then(
    () => true,
    () => false,
  );
}

async function removeWorktree(staged: Staged): Promise<void> {
  await runGitCommand(["worktree", "remove", "--force", staged.root], { cwd: staged.repo }).catch(
    () => undefined,
  );
}
