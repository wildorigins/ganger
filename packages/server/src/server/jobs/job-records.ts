import { mkdir, readFile, readdir, rm } from "node:fs/promises";
import path from "node:path";
import type { Logger } from "pino";
import { z } from "zod";
import { writeJsonFileAtomic } from "../atomic-file.js";

/** Enough chat to search a long job without letting one job's file grow without bound. */
export const MAX_RECORDED_CHAT_CHARS = 200_000;
const MAX_RECORDED_FILES = 500;
const WRITE_DELAY_MS = 2_000;

const ChatEntrySchema = z.object({
  role: z.enum(["user", "assistant"]),
  text: z.string(),
});

export const JobRecordSchema = z.object({
  agentId: z.string(),
  chat: z.array(ChatEntrySchema).default([]),
  chatChars: z.number().default(0),
  /** Files the agent edited or wrote, and files git reports as changed. */
  files: z.array(z.string()).default([]),
  /** Paths git last reported as changed, relative to the repository, for the merge check. */
  gitFiles: z.array(z.string()).default([]),
  tokens: z.number().default(0),
  changes: z.object({ added: z.number(), removed: z.number() }).nullable().default(null),
  /** The job's last commit and the base it branched from, to tell later whether it merged. */
  headSha: z.string().nullable().default(null),
  baseRef: z.string().nullable().default(null),
  repoRoot: z.string().nullable().default(null),
  userMessages: z.number().default(0),
  lastTurn: z.enum(["completed", "failed", "canceled"]).nullable().default(null),
  lastError: z.string().nullable().default(null),
  /** Settled when the job is archived; open jobs read their outcome from their state. */
  outcome: z
    .enum([
      "merged",
      "merged_after_changes",
      "not_kept",
      "thrown_away",
      "stopped",
      "stopped_at_limit",
      "finished",
    ])
    .nullable()
    .default(null),
  updatedAt: z.string(),
});

export type JobRecord = z.infer<typeof JobRecordSchema>;
export type JobChatEntry = z.infer<typeof ChatEntrySchema>;
export type SettledJobOutcome = NonNullable<JobRecord["outcome"]>;

export function emptyJobRecord(agentId: string, now = new Date()): JobRecord {
  return JobRecordSchema.parse({ agentId, updatedAt: now.toISOString() });
}

/** The newest messages that fit, when the whole chat is read again from the timeline. */
export function capChat(entries: readonly JobChatEntry[]): { chat: JobChatEntry[]; chars: number } {
  const chat: JobChatEntry[] = [];
  let chars = 0;
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]!;
    if (chars + entry.text.length > MAX_RECORDED_CHAT_CHARS && chat.length > 0) break;
    chat.unshift(entry);
    chars += entry.text.length;
  }
  return { chat, chars };
}

export function addFiles(record: JobRecord, files: readonly string[]): JobRecord {
  const known = new Set(record.files);
  const next = [...record.files];
  for (const file of files) {
    const trimmed = file.trim();
    if (!trimmed || known.has(trimmed) || next.length >= MAX_RECORDED_FILES) continue;
    known.add(trimmed);
    next.push(trimmed);
  }
  return next.length === record.files.length ? record : { ...record, files: next };
}

/**
 * One JSON file per job under `jobs/`, cached in memory. Writes are delayed a little so a busy
 * agent does not write its file on every message.
 */
export class JobRecordStore {
  private readonly dir: string;
  private readonly logger: Logger;
  private readonly records = new Map<string, JobRecord>();
  private readonly dirty = new Set<string>();
  private loadPromise: Promise<void> | null = null;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private flushing: Promise<void> = Promise.resolve();

  constructor(options: { gangerHome: string; logger: Logger }) {
    this.dir = path.join(options.gangerHome, "jobs");
    this.logger = options.logger;
  }

  async load(): Promise<void> {
    this.loadPromise ??= this.readAll();
    await this.loadPromise;
  }

  private async readAll(): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    const names = await readdir(this.dir).catch(() => [] as string[]);
    for (const name of names) {
      if (!name.endsWith(".json")) continue;
      try {
        const raw = JSON.parse(await readFile(path.join(this.dir, name), "utf8"));
        const record = JobRecordSchema.parse(raw);
        if (!this.records.has(record.agentId)) this.records.set(record.agentId, record);
      } catch (error) {
        this.logger.warn({ err: error, file: name }, "Skipping an unreadable job record");
      }
    }
  }

  get(agentId: string): JobRecord | null {
    return this.records.get(agentId) ?? null;
  }

  all(): JobRecord[] {
    return [...this.records.values()];
  }

  update(agentId: string, change: (record: JobRecord) => JobRecord): JobRecord {
    const current = this.records.get(agentId) ?? emptyJobRecord(agentId);
    const next = { ...change(current), updatedAt: new Date().toISOString() };
    this.records.set(agentId, next);
    this.dirty.add(agentId);
    this.scheduleFlush();
    return next;
  }

  async remove(agentId: string): Promise<void> {
    this.records.delete(agentId);
    this.dirty.delete(agentId);
    await rm(this.fileFor(agentId), { force: true });
  }

  private fileFor(agentId: string): string {
    return path.join(this.dir, `${agentId.replace(/[^a-zA-Z0-9_-]/g, "_")}.json`);
  }

  private scheduleFlush(): void {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flush();
    }, WRITE_DELAY_MS);
    this.flushTimer.unref?.();
  }

  async flush(): Promise<void> {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    const ids = [...this.dirty];
    this.dirty.clear();
    this.flushing = this.flushing.then(() => this.writeRecords(ids));
    await this.flushing;
  }

  private async writeRecords(ids: readonly string[]): Promise<void> {
    for (const id of ids) {
      const record = this.records.get(id);
      if (!record) continue;
      try {
        await writeJsonFileAtomic(this.fileFor(id), record);
      } catch (error) {
        this.logger.warn({ err: error, agentId: id }, "Could not save a job record");
      }
    }
  }
}
