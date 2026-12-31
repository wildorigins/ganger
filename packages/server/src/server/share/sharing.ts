import { execFile, spawn, type ChildProcess } from "node:child_process";
import { access, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { JobTemplateSchema } from "@ganger/protocol/jobs-messages";
import { StoredScheduleSchema, type StoredSchedule } from "@ganger/protocol/schedule/types";
import { UserMcpServerSchema, type JobDefaultsSettings } from "@ganger/protocol/settings-pages";
import type {
  JobVersion,
  JobVersions,
  MoveCheck,
  SharePeer,
  ShareState,
  SharingSettings,
} from "@ganger/protocol/share";
import type { AgentManager } from "../agent/agent-manager.js";
import type { ConnectedHosts } from "../connected-hosts/index.js";
import { CHECKS_LABEL } from "@ganger/protocol/board";
import type { JobsService } from "../jobs/jobs-service.js";
import type { LinkedDevices } from "../linked-devices/index.js";
import type { ScheduleService } from "../schedule/service.js";
import { DEFAULT_SHARING_SETTINGS } from "@ganger/protocol/share";
import type { SettingsPagesStore } from "../settings-pages/settings-store.js";
import { runGitCommand } from "../../utils/run-git-command.js";
import { GangerJobHost, type GangerJobHostOptions } from "./job-host.js";
import { listEnvFiles } from "./job-git-copy.js";
import {
  KeptItemsSchema,
  KeptOfferSchema,
  KeptSame,
  type KeptAnswer,
  type KeptCollection,
} from "./kept-same.js";
import { PeerChannel, PeerLostError } from "./peer-channel.js";
import { ShareService } from "./share-service.js";
import type { Peer } from "./shared-job-store.js";

const execFileAsync = promisify(execFile);
const KEEP_SAME_EVERY_MS = 15_000;

interface NetworkSettings {
  allow?: string[];
  off?: string[];
}

export interface SharingOptions extends Omit<
  GangerJobHostOptions,
  "peerOf" | "self" | "jobs" | "supervisor" | "agentManager"
> {
  serverId: string;
  agentManager: AgentManager;
  supervisor: GangerJobHostOptions["supervisor"];
  jobs: JobsService;
  schedules: ScheduleService;
  linkedDevices: LinkedDevices;
  settings: SettingsPagesStore;
  readNetwork: () => NetworkSettings;
  saveNetwork: (settings: NetworkSettings) => Promise<unknown>;
  onMains?: () => Promise<boolean>;
}

const VersionRequestSchema = z.object({
  agentId: z.string(),
  baseTree: z.string().regex(/^[0-9a-f]{40,64}$/),
  baseWorkedMs: z.number(),
});
const ToolSchema = z.object({
  command: z.string(),
  label: z.string(),
  major: z.number().nullable(),
});
type Tool = z.infer<typeof ToolSchema>;

/** Ganger on two linked PCs: who can be reached, what is copied when, and what is kept the same. */
export class Sharing {
  readonly service: ShareService;
  private readonly channel: PeerChannel;
  private readonly host: GangerJobHost;
  private readonly kept: KeptSame;
  private readonly listeners = new Set<() => void>();
  private readonly inReach = new Set<string>();
  private readonly fromCopy = new Set<string>();
  private readonly schemaTools = z.object({ tools: z.array(ToolSchema) });
  private serverIds = new Map<string, string>();
  private timer: NodeJS.Timeout | null = null;
  private awake: ChildProcess | null = null;
  private readonly cleanups: Array<() => void> = [];

  constructor(private readonly options: SharingOptions) {
    const { linkedDevices, logger } = options;
    this.channel = new PeerChannel(
      (deviceId) => linkedDevices.socket.open(deviceId, { kind: "share" }),
      logger,
    );
    linkedDevices.socket.handle("share", ({ deviceId, socket }) =>
      this.channel.accept(deviceId, socket),
    );
    this.host = new GangerJobHost({
      ...options,
      self: () => this.self(),
      peerOf: (agentId) => {
        const { state, rival } = this.service.store.get(agentId);
        return "peer" in state ? state.peer : rival;
      },
    });
    this.service = new ShareService({
      gangerHome: options.gangerHome,
      host: this.host,
      channel: this.channel,
      self: () => this.self(),
      reachable: () => this.reachable(),
      sendsSecrets: () => this.settings().sendSecrets,
      onTaken: (agentId) => this.onCheckpoint(agentId),
      logger,
    });
    this.kept = new KeptSame(options.gangerHome, this.collections(), Date.now, (kind) =>
      this.keepsSame(kind),
    );
    this.channel.handle("version", async (_device, body) =>
      this.describeVersion(VersionRequestSchema.parse(body)),
    );
    this.channel.handle("tools", async (_device, body) =>
      missingTools(this.schemaTools.parse(body).tools),
    );
    this.channel.handle("kept-offer", async (_device, body) =>
      this.kept.answer(KeptOfferSchema.parse(body).index),
    );
    this.channel.handle("kept-items", async (_device, body) =>
      this.kept.apply(KeptItemsSchema.parse(body).items),
    );
  }

  /** Before anything can start an agent, so a restart never wakes a job another PC has. */
  async load(): Promise<void> {
    await this.service.start();
    this.options.agentManager.setWriteGuard(this.service.writeRefusal);
  }

  start(hosts: ConnectedHosts): void {
    const { linkedDevices, settings, agentManager } = this.options;
    const follow = async () => {
      const directory = await hosts.list();
      this.serverIds = new Map(
        directory.hosts
          .filter((host) => host.source.id === "wildos-link" && host.serverId)
          .map((host) => [host.source.key, host.serverId!]),
      );
      this.changed();
    };
    this.cleanups.push(
      this.service.onChange(() => this.changed()),
      hosts.observe(() => void follow()),
      linkedDevices.socket.onDevices(() => this.meetNewPeers()),
      settings.onChange(() => {
        this.changed();
        void this.keepSame();
      }),
      agentManager.subscribe(
        (event) => {
          if (event.type === "agent_state") void this.stayAwake();
        },
        { replayState: false },
      ),
    );
    void follow();
    this.meetNewPeers();
    this.timer = setInterval(() => void this.keepSame(), KEEP_SAME_EVERY_MS);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    for (const cleanup of this.cleanups.splice(0)) cleanup();
    this.options.agentManager.setWriteGuard(null);
    this.awake?.kill();
    this.awake = null;
    this.channel.close();
  }

  observe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private changed(): void {
    for (const listener of this.listeners) listener();
  }

  settings(): SharingSettings {
    return this.options.settings.get().sharing ?? DEFAULT_SHARING_SETTINGS;
  }

  async setSettings(patch: Partial<SharingSettings>): Promise<SharingSettings> {
    await this.options.settings.set({ sharing: patch });
    void this.stayAwake();
    if (patch.keepCopies) this.copyEverything();
    if (patch.sameProjects || patch.sameNetwork || patch.sameMcpServers) void this.exchangeAll();
    return this.settings();
  }

  // Peers

  private self(): Peer {
    const self = this.options.linkedDevices.socket.selfDevice();
    return { deviceId: self?.id ?? "", name: self?.name ?? "this PC" };
  }

  private linkedPcs() {
    return this.options.linkedDevices.socket
      .list()
      .filter((device) => device.type !== "phone" && device.ganger);
  }

  private reachable(): Peer[] {
    return this.linkedPcs()
      .filter((device) => device.usable)
      .map((device) => ({ deviceId: device.id, name: device.name }));
  }

  private peerByServer(serverId: string): Peer {
    const [deviceId] = [...this.serverIds].find(([, id]) => id === serverId) ?? [];
    const peer = this.reachable().find((entry) => entry.deviceId === deviceId);
    if (!peer) throw new Error("That PC is out of reach.");
    return peer;
  }

  private meetNewPeers(): void {
    const now = this.reachable();
    for (const deviceId of this.inReach) {
      if (!now.some((peer) => peer.deviceId === deviceId)) this.inReach.delete(deviceId);
    }
    for (const peer of now) {
      if (this.inReach.has(peer.deviceId)) continue;
      this.inReach.add(peer.deviceId);
      void this.meet(peer).catch((error: unknown) => {
        // Tried again at the next change of the link, or by the timer.
        this.inReach.delete(peer.deviceId);
        this.options.logger.warn({ err: error, peer: peer.name }, "Could not catch up with a PC");
      });
    }
    this.changed();
  }

  private async meet(peer: Peer): Promise<void> {
    await this.service.meet(peer);
    await this.exchange(peer);
    this.copyEverything();
  }

  // Copies

  /** A turn ended and its checkpoint is saved. */
  onCheckpoint(agentId: string): void {
    if (!this.settings().keepCopies) return;
    for (const peer of this.reachable()) {
      void this.service.copyTo(agentId, peer).catch((error: unknown) => {
        if (error instanceof PeerLostError) return;
        this.options.logger.info({ err: error, agentId }, "A job was not copied");
      });
    }
  }

  private copyEverything(): void {
    if (!this.settings().keepCopies || this.reachable().length === 0) return;
    void this.openJobs()
      .then((agentIds) => {
        for (const agentId of agentIds) this.onCheckpoint(agentId);
        return undefined;
      })
      .catch(() => undefined);
  }

  private async openJobs(): Promise<string[]> {
    const records = await this.options.agentStorage.listActive();
    return records
      .filter((record) => !record.internal && !record.background && record.persistence?.sessionId)
      .filter((record) => !this.service.writeRefusal(record.id))
      .map((record) => record.id);
  }

  onArchived(agentId: string): void {
    if (this.reachable().length === 0) return;
    void this.service.dropCopies(agentId, this.reachable()).catch(() => undefined);
  }

  /** The job left for another PC, as opposed to having ended here. */
  hasLeft(agentId: string): boolean {
    return this.service.store.get(agentId).state.kind === "away";
  }

  // What the app asks for

  state(): ShareState {
    const socket = this.options.linkedDevices.socket;
    const idOf = (deviceId: string) => this.serverIds.get(deviceId) ?? null;
    const peers: SharePeer[] = this.linkedPcs().map((device) => ({
      serverId: idOf(device.id),
      name: device.name,
      type: device.type === "laptop" ? "laptop" : "desktop",
      online: device.usable,
    }));
    const { service } = this;
    const known = new Set([
      ...service.store.all().map((job) => job.agentId),
      ...service.copiedJobs(),
    ]);
    return {
      self: {
        serverId: this.options.serverId,
        name: this.self().name,
        type: socket.selfDevice()?.type ?? "desktop",
      },
      peers,
      jobs: [...known].flatMap((agentId) => {
        const { state, rival } = service.store.get(agentId);
        if (state.kind === "arriving") return [];
        const times = [...service.lastSent(agentId).values()].toSorted();
        return {
          agentId,
          state: state.kind,
          peerName: "peer" in state ? state.peer.name : (rival?.name ?? null),
          rival: rival !== null || state.kind === "held",
          copiedAt: times.at(-1) ?? null,
        };
      }),
      copies: service.listCopies().map((copy) => ({
        agentId: copy.agentId,
        at: copy.at,
        fromServerId: idOf(copy.from.deviceId),
        fromName: copy.from.name,
        title: copy.title,
        provider: copy.provider,
        projectName: copy.projectName,
        working: copy.working,
      })),
      moves: service.listMoves().map((move) => ({
        agentId: move.agentId,
        peerName: move.peer.name,
        direction: move.direction,
        phase: move.phase,
        fromCopy: this.fromCopy.has(move.agentId),
      })),
      settings: this.settings(),
    };
  }

  async check(agentId: string, toServerId: string): Promise<MoveCheck> {
    const peer = this.peerByServer(toServerId);
    const job = await this.host.find(agentId);
    const [changed, settingsFiles, tools] = await Promise.all([
      runGitCommand(["status", "--porcelain", "-z", "--untracked-files=all"], { cwd: job.root }),
      this.settings().sendSecrets ? listEnvFiles(job.root) : [],
      projectTools(job.root),
    ]);
    const against = job.baseBranch
      ? await runGitCommand(["diff", "--name-only", "-z", `${job.baseBranch}...HEAD`], {
          cwd: job.root,
          acceptExitCodes: [0, 128],
        })
      : null;
    const files = new Set([
      ...changed.stdout.split("\0").flatMap((line) => (line.length > 3 ? [line.slice(3)] : [])),
      ...(against?.stdout.split("\0").filter(Boolean) ?? []),
    ]);
    const refusal = await this.service.askPeer(agentId, peer).then(
      () => null,
      (error: unknown) => {
        if (error instanceof PeerLostError) throw error;
        return error instanceof Error ? error.message : String(error);
      },
    );
    return {
      changedFiles: files.size,
      settingsFiles,
      agentLabel: this.options.providers.getProviderLabel(String(job.record.provider)),
      refusal,
      missingTools: await this.channel
        .call<string[]>(peer.deviceId, "tools", { tools })
        .catch(() => []),
    };
  }

  move(agentId: string, toServerId: string): Promise<void> {
    return this.service.move(agentId, this.peerByServer(toServerId));
  }

  async carryOn(agentId: string): Promise<void> {
    this.fromCopy.add(agentId);
    try {
      await this.service.carryOn(agentId);
    } finally {
      this.fromCopy.delete(agentId);
      this.changed();
    }
  }

  async versions(agentId: string): Promise<JobVersions> {
    const { peer, base } = await this.service.split(agentId);
    const input = { agentId, baseTree: base.tree, baseWorkedMs: base.workedMs };
    const [here, there] = await Promise.all([
      this.describeVersion(input),
      this.channel.call<JobVersion>(peer.deviceId, "version", input),
    ]);
    return { sameUntil: base.at, here, there, peerName: peer.name };
  }

  private async describeVersion(input: z.infer<typeof VersionRequestSchema>): Promise<JobVersion> {
    const { agentId, baseTree, baseWorkedMs } = input;
    const job = await this.host.find(agentId);
    const now = await this.service.describeVersion(agentId);
    const stat = await runGitCommand(["diff", "--numstat", "-z", baseTree, now.tree], {
      cwd: job.root,
    });
    const lines = stat.stdout.split("\0").filter((line) => /^\d+\t|^-\t/.test(line));
    const counts = lines.map((line) => line.split("\t").map((part) => Number(part) || 0));
    const checks = (job.record.labels as Record<string, string> | undefined)?.[CHECKS_LABEL];
    return {
      files: lines.length,
      added: counts.reduce((sum, [added]) => sum + (added ?? 0), 0),
      removed: counts.reduce((sum, [, removed]) => sum + (removed ?? 0), 0),
      workedMs: Math.max(0, workedMs(job.records.run) - baseWorkedMs),
      summary: await this.options.agentManager.getLastAssistantMessage(agentId).catch(() => null),
      checks: checks === "passed" || checks === "failed" || checks === "running" ? checks : null,
    };
  }

  // Kept the same on both

  private async keepSame(): Promise<void> {
    for (const peer of this.reachable()) {
      if (!this.inReach.has(peer.deviceId)) this.meetNewPeers();
    }
    try {
      if (!(await this.kept.scan())) return;
      for (const peer of this.reachable()) await this.exchange(peer);
    } catch (error) {
      this.options.logger.warn({ err: error }, "Settings were not sent to the other PC");
    }
  }

  private keepsSame(kind: string): boolean {
    const { sameProjects, sameNetwork, sameMcpServers } = this.settings();
    if (kind === "mcp") return sameMcpServers;
    return kind === "address" || kind === "permissions" ? sameNetwork : sameProjects;
  }

  private async exchangeAll(): Promise<void> {
    for (const peer of this.reachable()) {
      await this.exchange(peer).catch((error: unknown) =>
        this.options.logger.info({ err: error }, "Settings were not sent to the other PC"),
      );
    }
  }

  private async exchange(peer: Peer): Promise<void> {
    const offer = await this.kept.offer();
    const answer = await this.channel.call<KeptAnswer>(peer.deviceId, "kept-offer", offer);
    await this.kept.apply(KeptItemsSchema.parse({ items: answer.newer }).items);
    const items = await this.kept.pick(answer.wanted);
    if (items.length > 0) await this.channel.call(peer.deviceId, "kept-items", { items });
  }

  private collections(): Record<string, KeptCollection> {
    const { jobs, schedules, settings, readNetwork, saveNetwork } = this.options;
    const { templates } = jobs;
    return {
      template: {
        read: async () =>
          new Map(await this.withProjects(await templates.list(), (entry) => entry.projectRoot)),
        write: async (id, value) => {
          if (value === null) return templates.replace(id, null);
          const { item, folder } = await this.fromOtherPc(value);
          const template = JobTemplateSchema.parse(item);
          return templates.replace(id, { ...template, projectRoot: folder ?? null });
        },
      },
      schedule: {
        read: async () => {
          const mine = (await schedules.list()).map((schedule) => this.withOwner(schedule));
          return new Map(await this.withProjects(mine, scheduleFolder));
        },
        write: async (id, value) => {
          if (value === null) return schedules.replace(id, null);
          const { item, folder } = await this.fromOtherPc(value);
          const schedule = StoredScheduleSchema.parse(item);
          if (schedule.target.type === "new-agent" && folder) {
            schedule.target = {
              ...schedule.target,
              config: { ...schedule.target.config, cwd: folder },
            };
          }
          return schedules.replace(id, schedule);
        },
      },
      address: {
        read: async () => {
          const { allow = [], off = [] } = readNetwork();
          const entries = new Map<string, unknown>(allow.map((host) => [host, { on: true }]));
          for (const host of off) entries.set(host, { on: false, added: allow.includes(host) });
          return entries;
        },
        write: async (host, value) => {
          const network = readNetwork();
          const allow = new Set(network.allow);
          const off = new Set(network.off);
          const state = z.object({ on: z.boolean(), added: z.boolean().default(false) });
          const wanted = value === null ? null : state.parse(value);
          if (wanted && (wanted.on || wanted.added)) allow.add(host);
          else allow.delete(host);
          if (wanted && !wanted.on) off.add(host);
          else off.delete(host);
          await saveNetwork({ allow: [...allow].toSorted(), off: [...off].toSorted() });
        },
      },
      mcp: {
        read: async () =>
          new Map(settings.get().mcpServers.map((server) => [server.name, server] as const)),
        write: async (name, value) => {
          const others = settings.get().mcpServers.filter((server) => server.name !== name);
          const next = value === null ? others : [...others, UserMcpServerSchema.parse(value)];
          await settings.set({ mcpServers: next });
        },
      },
      permissions: {
        read: async () => {
          const { permissions, limits } = settings.get().jobDefaults;
          return new Map([["defaults", { permissions, limits }]]);
        },
        write: async (_id, value) => {
          if (value === null) return;
          await settings.set({
            jobDefaults: value as Pick<JobDefaultsSettings, "permissions" | "limits">,
          });
        },
      },
    };
  }

  private withOwner(schedule: StoredSchedule): StoredSchedule {
    if (schedule.runsOn) return schedule;
    return { ...schedule, runsOn: { serverId: this.options.serverId, name: this.self().name } };
  }

  /** Beside each thing goes which project its folder is, since the folder differs on each PC. */
  private async withProjects<T extends { id: string }>(
    items: readonly T[],
    folderOf: (item: T) => string | null,
  ): Promise<Array<[string, unknown]>> {
    return Promise.all(
      items.map(async (item): Promise<[string, unknown]> => {
        const folder = folderOf(item);
        const project = folder ? await this.host.describeProject(folder) : null;
        return [item.id, { item, project }];
      }),
    );
  }

  private async fromOtherPc(value: unknown) {
    const { item, project } = z
      .object({ item: z.unknown(), project: GangerJobHost.projectSchema.nullable() })
      .parse(value);
    return { item, folder: project ? await this.host.findProject({ project }) : null };
  }

  // Staying awake

  private async stayAwake(): Promise<void> {
    if (process.platform !== "linux") return;
    const working = this.options.agentManager
      .listAgents()
      .some((agent) => agent.lifecycle === "running" && agent.pendingPermissions.size === 0);
    const wanted =
      working && this.settings().stayAwake && (await (this.options.onMains ?? isOnMains)());
    if (!wanted) {
      this.awake?.kill();
      this.awake = null;
      return;
    }
    if (this.awake) return;
    const child = spawn(
      "systemd-inhibit",
      [
        "--what=idle",
        "--who=Ganger",
        "--why=Agents are working",
        "--mode=block",
        "sleep",
        "infinity",
      ],
      { stdio: "ignore" },
    );
    this.awake = child;
    const gone = () => {
      if (this.awake === child) this.awake = null;
    };
    child.on("error", gone);
    child.on("exit", gone);
  }
}

function scheduleFolder(schedule: StoredSchedule): string | null {
  return schedule.target.type === "new-agent" ? schedule.target.config.cwd : null;
}

function workedMs(run: unknown): number {
  const parsed = z.object({ runningMs: z.number() }).safeParse(run);
  return parsed.success ? parsed.data.runningMs : 0;
}

const POWER = "/sys/class/power_supply";

/** A PC without a battery has nothing to run down. */
async function isOnMains(): Promise<boolean> {
  const supplies = await readdir(POWER).catch(() => [] as string[]);
  const read = (name: string, file: string) =>
    readFile(path.join(POWER, name, file), "utf8").then(
      (text) => text.trim(),
      () => "",
    );
  const states = await Promise.all(
    supplies.map(async (name) => ({
      type: await read(name, "type"),
      online: await read(name, "online"),
      scope: await read(name, "scope"),
    })),
  );
  // A mouse or a headset has a battery too.
  const battery = states.some((supply) => supply.type === "Battery" && supply.scope !== "Device");
  return !battery || states.some((supply) => supply.type !== "Battery" && supply.online === "1");
}

const TOOL_FILES: Array<{ files: string[]; command: string; label: string }> = [
  { files: ["package.json", ".nvmrc", ".node-version"], command: "node", label: "Node" },
  { files: ["go.mod"], command: "go", label: "Go" },
  { files: ["Cargo.toml"], command: "cargo", label: "Rust" },
  { files: ["pyproject.toml", "requirements.txt"], command: "python3", label: "Python" },
  { files: ["composer.json"], command: "php", label: "PHP" },
];

/** What the project is built with, going by the files at its top. */
async function projectTools(root: string): Promise<Tool[]> {
  const has = (file: string) =>
    access(path.join(root, file)).then(
      () => true,
      () => false,
    );
  const tools: Tool[] = [];
  for (const { files, command, label } of TOOL_FILES) {
    if (!(await Promise.all(files.map(has))).some(Boolean)) continue;
    const pinned =
      command === "node"
        ? await readFile(path.join(root, ".nvmrc"), "utf8")
            .catch(() => readFile(path.join(root, ".node-version"), "utf8"))
            .catch(() => "")
        : "";
    const major = Number(/^v?(\d+)/.exec(pinned.trim())?.[1]);
    tools.push({ command, label, major: major || null });
  }
  return tools;
}

const KNOWN_COMMANDS = new Set(TOOL_FILES.map((tool) => tool.command));

async function missingTools(tools: readonly Tool[]): Promise<string[]> {
  const missing: string[] = [];
  for (const { command, label, major } of tools) {
    // The other PC names the tool, so only ones on this list are ever run.
    if (!KNOWN_COMMANDS.has(command)) continue;
    const args = command === "go" ? ["version"] : ["--version"];
    const version = await execFileAsync(command, args, { timeout: 5_000 }).then(
      ({ stdout }) => Number(/(\d+)\./.exec(stdout)?.[1]),
      () => null,
    );
    if (version === null || (major !== null && version !== major)) {
      missing.push(major === null ? label : `${label} ${major}`);
    }
  }
  return missing;
}
