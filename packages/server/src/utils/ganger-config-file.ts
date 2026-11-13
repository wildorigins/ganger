import { constants, type Stats } from "node:fs";
import { open, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import pLimit from "p-limit";
import { withTimeout } from "./promise-timeout.js";
import { setImmediate as nextTurn } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import {
  GangerConfigRawSchema,
  GangerConfigSchema,
  type GangerConfig,
  type GangerConfigRaw,
  type GangerConfigRevision,
  type ProjectConfigRpcError,
} from "@ganger/protocol/ganger-config-schema";
export {
  GangerConfigRevisionSchema,
  ProjectConfigRpcErrorSchema,
  type GangerConfigRevision,
  type ProjectConfigRpcError,
} from "@ganger/protocol/ganger-config-schema";

export const GANGER_CONFIG_FILE_NAME = "ganger.json";
// Configuration is deliberately small. Bound both IO and main-thread JSON/schema work.
export const MAX_GANGER_CONFIG_BYTES = 256 * 1024;

export type ReadGangerConfigForEditResult =
  | { ok: true; config: GangerConfigRaw | null; revision: GangerConfigRevision | null }
  | { ok: false; error: ProjectConfigRpcError };
export type ReadGangerConfigResult =
  | { ok: true; config: GangerConfig | null }
  | { ok: false; configPath: string; error: unknown };
export type WriteGangerConfigForEditResult =
  | { ok: true; config: GangerConfigRaw; revision: GangerConfigRevision }
  | { ok: false; error: ProjectConfigRpcError };
export interface WriteGangerConfigForEditInput {
  repoRoot: string;
  config: GangerConfigRaw;
  expectedRevision: GangerConfigRevision | null;
}

export function resolveGangerConfigPath(repoRoot: string): string {
  return join(repoRoot, GANGER_CONFIG_FILE_NAME);
}

function revision(stats: Stats): GangerConfigRevision {
  return { mtimeMs: stats.mtimeMs, size: stats.size };
}

async function inspect(repoRoot: string): Promise<Stats | null> {
  try {
    return await stat(resolveGangerConfigPath(repoRoot));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export async function statGangerConfigPath(repoRoot: string): Promise<GangerConfigRevision | null> {
  const stats = await inspect(repoRoot);
  return stats ? revision(stats) : null;
}

function admit(stats: Stats): void {
  if (!stats.isFile() || stats.size > MAX_GANGER_CONFIG_BYTES) {
    throw new Error(`ganger.json must be a regular file of at most ${MAX_GANGER_CONFIG_BYTES} bytes`);
  }
}

function fingerprint(stats: Stats | null): string {
  return stats
    ? `${stats.dev}:${stats.ino}:${stats.size}:${stats.mtimeMs}:${stats.ctimeMs}`
    : "missing";
}

// The record schema validates every script synchronously. Validate bounded groups
// through the same schemas so thousands of script entries do not monopolize a turn.
async function validateConfig(json: unknown): Promise<{
  edit: ReturnType<typeof GangerConfigRawSchema.safeParse>;
  runtime: GangerConfig;
}> {
  if (json === null || typeof json !== "object" || Array.isArray(json)) {
    return { edit: GangerConfigRawSchema.safeParse(json), runtime: GangerConfigSchema.parse(json) };
  }
  const scripts = (json as Record<string, unknown>).scripts;
  if (scripts === null || typeof scripts !== "object" || Array.isArray(scripts)) {
    return { edit: GangerConfigRawSchema.safeParse(json), runtime: GangerConfigSchema.parse(json) };
  }
  const withoutScripts = { ...json, scripts: {} };
  let edit = GangerConfigRawSchema.safeParse(withoutScripts);
  const runtime = GangerConfigSchema.parse(withoutScripts);
  const entries = Object.entries(scripts);
  if (entries.length > 32) await nextTurn();
  let lastYield = performance.now();
  for (let offset = 0; offset < entries.length; offset += 32) {
    const group = { scripts: Object.fromEntries(entries.slice(offset, offset + 32)) };
    if (edit.success) {
      const parsed = GangerConfigRawSchema.safeParse(group);
      if (parsed.success) Object.assign(edit.data.scripts!, parsed.data.scripts);
      else edit = parsed;
    }
    Object.assign(runtime.scripts!, GangerConfigSchema.parse(group).scripts);
    if (performance.now() - lastYield >= 2) {
      await nextTurn();
      lastYield = performance.now();
    }
  }
  return { edit, runtime };
}

interface Snapshot {
  fingerprint: string;
  edit: ReadGangerConfigForEditResult;
  runtime: ReadGangerConfigResult;
}

// How long a caller waits for the filesystem, including time queued behind other roots.
const READ_BUDGET_MS = 5_000;
// Above the roots a busy daemon lists: a listing that visits more roots than this evicts the next one it needs.
const MAX_SNAPSHOTS = 1_024;
const UNAVAILABLE = Symbol("project config unavailable");

/** Owns config admission, snapshots and daemon read/modify/write ordering for every consumer. */
class ProjectConfigOwner {
  // A stalled mount retains its slot until the OS returns; never consume the whole fs pool.
  private readonly filesystemOperations = pLimit(2);
  private readonly pendingAliases = new Map<string, Promise<string>>();
  private readonly snapshots = new Map<string, Snapshot>();
  private readonly pending = new Map<
    string,
    { kind: "read" | "write"; promise: Promise<unknown> }
  >();

  async resolveRoot(repoRoot: string, activeRoots: Set<string>): Promise<string | null> {
    const root = resolve(repoRoot);
    if (activeRoots.has(root)) return root;
    let pending = this.pendingAliases.get(root);
    if (!pending) {
      pending = this.filesystemOperations(() => realpath(root)).finally(() =>
        this.pendingAliases.delete(root),
      );
      this.pendingAliases.set(root, pending);
    }
    try {
      const alias = await withTimeout(pending, 5_000, "Project root unavailable");
      return activeRoots.has(alias) ? alias : null;
    } catch {
      return null;
    }
  }

  private async serialized<T>(
    root: string,
    kind: "read" | "write",
    operation: () => Promise<T>,
  ): Promise<T> {
    const previous = this.pending.get(root);
    if (kind === "read" && previous?.kind === "read") return previous.promise as Promise<T>;
    const next = (async () => {
      await previous?.promise.catch(() => undefined);
      return this.filesystemOperations(operation);
    })();
    this.pending.set(root, { kind, promise: next });
    try {
      return await next;
    } finally {
      if (this.pending.get(root)?.promise === next) this.pending.delete(root);
    }
  }

  private remember(root: string, snapshot: Snapshot): Snapshot {
    this.snapshots.delete(root);
    this.snapshots.set(root, snapshot);
    // Worktrees come and go; retain only a bounded set of reusable snapshots.
    if (this.snapshots.size > MAX_SNAPSHOTS)
      this.snapshots.delete(this.snapshots.keys().next().value!);
    return snapshot;
  }

  async read(repoRoot: string): Promise<Snapshot> {
    const checked = await this.check(resolve(repoRoot));
    if (checked === UNAVAILABLE) throw new Error("Project config unavailable");
    return checked;
  }

  /** A check the filesystem does not answer in time answers the last config read for that root. */
  async readOrLastKnown(repoRoot: string): Promise<Snapshot> {
    const root = resolve(repoRoot);
    const checked = await this.check(root);
    if (checked !== UNAVAILABLE) return checked;
    const known = this.snapshots.get(root);
    if (!known) throw new Error("Project config unavailable");
    return known;
  }

  private async check(root: string): Promise<Snapshot | typeof UNAVAILABLE> {
    let budget: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        this.serialized(root, "read", () => this.load(root)),
        new Promise<typeof UNAVAILABLE>((settle) => {
          budget = setTimeout(settle, READ_BUDGET_MS, UNAVAILABLE);
        }),
      ]);
    } finally {
      clearTimeout(budget);
    }
  }

  private async load(root: string): Promise<Snapshot> {
    const stats = await inspect(root);
    if (stats) admit(stats);
    const key = fingerprint(stats);
    const cached = this.snapshots.get(root);
    if (cached?.fingerprint === key) return this.remember(root, cached);
    let json: unknown = null;
    if (stats) {
      // O_NONBLOCK prevents a regular-file -> FIFO replacement between stat and open
      // from waiting for a writer. Check the opened descriptor again before any read.
      const handle = await open(
        resolveGangerConfigPath(root),
        constants.O_RDONLY | constants.O_NONBLOCK,
      );
      try {
        const openedStats = await handle.stat();
        admit(openedStats);
        const bytes = Buffer.alloc(MAX_GANGER_CONFIG_BYTES + 1);
        let length = 0;
        while (length < bytes.length) {
          const { bytesRead } = await handle.read(bytes, length, bytes.length - length, null);
          if (bytesRead === 0) break;
          length += bytesRead;
        }
        if (length > MAX_GANGER_CONFIG_BYTES) throw new Error("ganger.json exceeds byte limit");
        // Never publish bytes under a revision that did not describe the opened file.
        if (fingerprint(await handle.stat()) !== fingerprint(openedStats)) {
          throw new Error("ganger.json changed while reading; retry the operation");
        }
        try {
          json = JSON.parse(bytes.toString("utf8", 0, length));
        } catch (error) {
          return this.remember(root, {
            fingerprint: key,
            edit: { ok: false, error: { code: "invalid_project_config" } },
            runtime: { ok: false, configPath: resolveGangerConfigPath(root), error },
          });
        }
        if (fingerprint(openedStats) !== key) {
          throw new Error("ganger.json was replaced while reading; retry the operation");
        }
      } finally {
        await handle.close();
      }
    }
    const validated = json === null ? null : await validateConfig(json);
    const parsed = validated?.edit ?? null;
    let edit: ReadGangerConfigForEditResult = { ok: true, config: null, revision: null };
    if (parsed !== null) {
      edit = parsed.success
        ? { ok: true, config: parsed.data, revision: stats ? revision(stats) : null }
        : { ok: false, error: { code: "invalid_project_config" } };
    }
    return this.remember(root, {
      fingerprint: key,
      edit,
      runtime: { ok: true, config: validated?.runtime ?? null },
    });
  }

  async write(input: WriteGangerConfigForEditInput): Promise<WriteGangerConfigForEditResult> {
    const root = resolve(input.repoRoot);
    return this.serialized(root, "write", async () => {
      const { edit: parsed, runtime } = await validateConfig(input.config);
      if (!parsed.success) return { ok: false, error: { code: "invalid_project_config" } };
      const content = `${JSON.stringify(parsed.data, null, 2)}\n`;
      if (Buffer.byteLength(content) > MAX_GANGER_CONFIG_BYTES) {
        return { ok: false, error: { code: "invalid_project_config" } };
      }
      const tempPath = join(root, `.${GANGER_CONFIG_FILE_NAME}.${process.pid}.${randomUUID()}.tmp`);
      try {
        await writeFile(tempPath, content, { flag: "wx" });
        const savedStats = await stat(tempPath);
        const savedRevision = revision(savedStats);
        const currentStats = await inspect(root);
        if (currentStats) admit(currentStats);
        const currentRevision = currentStats ? revision(currentStats) : null;
        if (!gangerConfigRevisionsEqual(currentRevision, input.expectedRevision)) {
          return { ok: false, error: { code: "stale_project_config", currentRevision } };
        }
        // Serialized against daemon edits. External writers still have the existing
        // optimistic stat/rename race; revision tokens remain mtime + size.
        await rename(tempPath, resolveGangerConfigPath(root));
        // Remember what was saved without another read, so a late check right after the save
        // still has a config to show. A rename that changes ctime only costs the next check a reload.
        this.remember(root, {
          fingerprint: fingerprint(savedStats),
          edit: { ok: true, config: parsed.data, revision: savedRevision },
          runtime: { ok: true, config: runtime },
        });
        return { ok: true, config: parsed.data, revision: savedRevision };
      } catch {
        return { ok: false, error: { code: "write_failed" } };
      } finally {
        await rm(tempPath, { force: true }).catch(() => undefined);
      }
    });
  }
}

const projectConfig = new ProjectConfigOwner();

export function resolveProjectConfigRoot(
  repoRoot: string,
  activeRoots: Set<string>,
): Promise<string | null> {
  return projectConfig.resolveRoot(repoRoot, activeRoots);
}

export async function readGangerConfig(repoRoot: string): Promise<ReadGangerConfigResult> {
  try {
    return (await projectConfig.read(repoRoot)).runtime;
  } catch (error) {
    return { ok: false, configPath: resolveGangerConfigPath(repoRoot), error };
  }
}

/**
 * For callers that show a config, such as workspace listings and script status: a slow filesystem
 * answers the last config read instead of none. Edits and execution use readGangerConfig.
 */
export async function readGangerConfigOrLastKnown(repoRoot: string): Promise<ReadGangerConfigResult> {
  try {
    return (await projectConfig.readOrLastKnown(repoRoot)).runtime;
  } catch (error) {
    return { ok: false, configPath: resolveGangerConfigPath(repoRoot), error };
  }
}

export async function readGangerConfigForEdit(
  repoRoot: string,
): Promise<ReadGangerConfigForEditResult> {
  try {
    return (await projectConfig.read(repoRoot)).edit;
  } catch {
    return { ok: false, error: { code: "invalid_project_config" } };
  }
}

export function writeGangerConfigForEdit(
  input: WriteGangerConfigForEditInput,
): Promise<WriteGangerConfigForEditResult> {
  return projectConfig.write(input);
}

function gangerConfigRevisionsEqual(
  left: GangerConfigRevision | null,
  right: GangerConfigRevision | null,
): boolean {
  if (left === null || right === null) return left === right;
  return left.mtimeMs === right.mtimeMs && left.size === right.size;
}
