import { execFile } from "node:child_process";
import { lstat, readdir, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { CleanupSettings, StorageUsage } from "@ganger/protocol/settings-pages";

const execFileAsync = promisify(execFile);
const DAY_MS = 24 * 60 * 60 * 1000;

/** What Ganger keeps in its own folder besides job folders: chats, activity and logs. */
const HISTORY_ENTRIES = new Set([
  "agents",
  "creations",
  "schedules",
  "network",
  "jobs",
  "notifications",
]);

export interface StorageWorkspace {
  workspaceId: string;
  /** The job's folder, when Ganger made it. */
  folder: string | null;
  archivedAt: string | null;
  merged: () => Promise<boolean>;
}

export interface StorageAgent {
  id: string;
  workspaceId: string | null;
  archivedAt: string | null;
  lastActivityAt: string;
}

export interface StorageServiceOptions {
  gangerHome: string;
  worktreesRoot: string;
  settings: () => CleanupSettings;
  listWorkspaces: () => Promise<StorageWorkspace[]>;
  removeFolder: (workspace: StorageWorkspace) => Promise<void>;
  listAgents: () => Promise<StorageAgent[]>;
  removeAgent: (agentId: string) => Promise<void>;
  now?: () => number;
  logger?: { warn(obj: object, msg?: string): void; info(obj: object, msg?: string): void };
}

export interface CleanupResult {
  freedBytes: number;
  removed: number;
}

/** The size of a folder on disk in bytes, without following links out of it. */
export async function folderBytes(dir: string): Promise<number> {
  try {
    await stat(dir);
  } catch {
    return 0;
  }
  if (process.platform !== "win32") {
    try {
      const { stdout } = await execFileAsync("du", ["-sk", dir], { timeout: 120_000 });
      const kib = Number.parseInt(stdout.split(/\s/)[0] ?? "", 10);
      if (Number.isFinite(kib)) return kib * 1024;
    } catch {
      // du reports unreadable files and still prints a total; without one, walk the folder.
    }
  }
  return walkBytes(dir);
}

async function walkBytes(dir: string): Promise<number> {
  let total = 0;
  const pending = [dir];
  while (pending.length > 0) {
    const current = pending.pop()!;
    const entries = await readdir(current, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        pending.push(full);
      } else {
        total += await lstat(full).then(
          (info) => info.size,
          () => 0,
        );
      }
    }
  }
  return total;
}

/** The job folders under the worktrees root: one level per project, then one per job. */
export async function listJobFolders(worktreesRoot: string): Promise<string[]> {
  const projects = await readdir(worktreesRoot, { withFileTypes: true }).catch(() => []);
  const folders = await Promise.all(
    projects
      .filter((entry) => entry.isDirectory())
      .map(async (project) => {
        const dir = path.join(worktreesRoot, project.name);
        const jobs = await readdir(dir, { withFileTypes: true }).catch(() => []);
        return jobs.filter((entry) => entry.isDirectory()).map((job) => path.join(dir, job.name));
      }),
  );
  return folders.flat();
}

export function homeRelative(target: string, home = os.homedir()): string {
  const relative = path.relative(home, target);
  if (relative === "") return "~";
  if (!relative.startsWith("..") && !path.isAbsolute(relative)) return `~/${relative}`;
  return target;
}

function olderThan(iso: string | null, days: number | null, now: number): boolean {
  if (!iso || days === null) return false;
  const at = Date.parse(iso);
  return Number.isFinite(at) && now - at >= days * DAY_MS;
}

/**
 * What Ganger stores and the clean-up that keeps it in bounds. Job folders of merged jobs go
 * after a while (their branch and chat stay), jobs thrown away go whole, and old chats of
 * finished work go after the history period. Over the limit, the oldest merged folders go first.
 */
export class StorageService {
  private lastCleanup: StorageUsage["lastCleanup"] = null;
  private running: Promise<CleanupResult> | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly options: StorageServiceOptions) {}

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  async usage(): Promise<StorageUsage> {
    const { worktreesRoot } = this.options;
    const [jobFolders, jobBytes, historyBytes] = await Promise.all([
      listJobFolders(worktreesRoot),
      folderBytes(worktreesRoot),
      this.historyBytes(),
    ]);
    return {
      jobFolders: { bytes: jobBytes, count: jobFolders.length },
      history: { bytes: historyBytes, count: 0 },
      jobFoldersPath: homeRelative(worktreesRoot),
      jobFoldersAbsolutePath: worktreesRoot,
      lastCleanup: this.lastCleanup,
    };
  }

  private async historyBytes(): Promise<number> {
    const { gangerHome } = this.options;
    const entries = await readdir(gangerHome, { withFileTypes: true }).catch(() => []);
    const targets = entries
      .filter(
        (entry) =>
          (entry.isDirectory() && HISTORY_ENTRIES.has(entry.name)) ||
          (entry.isFile() && entry.name.endsWith(".log")),
      )
      .map((entry) => path.join(gangerHome, entry.name));
    const sizes = await Promise.all(targets.map((target) => folderBytes(target)));
    return sizes.reduce((sum, size) => sum + size, 0);
  }

  /** Runs the clean-up now; a second call while one runs waits for the same one. */
  cleanUp(): Promise<CleanupResult> {
    this.running ??= this.runCleanup().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  /** Cleans up once an hour, starting a minute after the daemon starts. */
  start(): void {
    const tick = () => {
      void this.cleanUp().catch((error) =>
        this.options.logger?.warn({ err: error }, "Storage clean-up failed"),
      );
    };
    const first = setTimeout(() => {
      tick();
      this.timer = setInterval(tick, 60 * 60 * 1000);
      this.timer.unref();
    }, 60_000);
    first.unref();
    this.timer = first;
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private async runCleanup(): Promise<CleanupResult> {
    const settings = this.options.settings();
    const now = this.now();
    let freedBytes = 0;
    let removed = 0;
    const workspaces = await this.options.listWorkspaces();
    const discarded = new Set<string>();
    const mergedFolders: Array<{ workspace: StorageWorkspace; bytes: number }> = [];

    for (const workspace of workspaces) {
      if (!workspace.folder || !workspace.archivedAt) continue;
      const bytes = await folderBytes(workspace.folder);
      if (bytes === 0) continue;
      const merged = await workspace.merged().catch(() => false);
      if (merged) {
        if (olderThan(workspace.archivedAt, settings.mergedJobFolderDays, now)) {
          if (await this.removeFolder(workspace)) {
            freedBytes += bytes;
            removed += 1;
          }
        } else {
          mergedFolders.push({ workspace, bytes });
        }
      } else if (olderThan(workspace.archivedAt, settings.discardedJobDays, now)) {
        discarded.add(workspace.workspaceId);
        if (await this.removeFolder(workspace)) {
          freedBytes += bytes;
          removed += 1;
        }
      }
    }

    for (const agent of await this.options.listAgents()) {
      if (!agent.archivedAt) continue;
      const thrownAway = agent.workspaceId !== null && discarded.has(agent.workspaceId);
      if (thrownAway || olderThan(agent.lastActivityAt, settings.chatHistoryDays, now)) {
        await this.options
          .removeAgent(agent.id)
          .catch((error) =>
            this.options.logger?.warn({ err: error, agentId: agent.id }, "Could not remove chat"),
          );
      }
    }

    const usage = await this.usage();
    let total = usage.jobFolders.bytes + usage.history.bytes;
    mergedFolders.sort(
      (a, b) => Date.parse(a.workspace.archivedAt!) - Date.parse(b.workspace.archivedAt!),
    );
    for (const entry of mergedFolders) {
      if (total <= settings.limitBytes) break;
      if (await this.removeFolder(entry.workspace)) {
        total -= entry.bytes;
        freedBytes += entry.bytes;
        removed += 1;
      }
    }

    this.lastCleanup = { at: new Date(now).toISOString(), freedBytes, removed };
    if (removed > 0) this.options.logger?.info({ freedBytes, removed }, "Storage cleaned up");
    return { freedBytes, removed };
  }

  private async removeFolder(workspace: StorageWorkspace): Promise<boolean> {
    try {
      await this.options.removeFolder(workspace);
      return true;
    } catch (error) {
      this.options.logger?.warn(
        { err: error, workspaceId: workspace.workspaceId },
        "Could not remove a job folder",
      );
      return false;
    }
  }
}
