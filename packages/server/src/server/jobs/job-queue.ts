import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Logger } from "pino";
import { z } from "zod";
import type { BoardAgent } from "@ganger/protocol/board";
import { QueuedJobSchema, type JobQueueState } from "@ganger/protocol/job-queue";
import {
  readyWaitingJobs,
  type RunnerPolicy,
  type WaitingJob,
} from "@ganger/protocol/planned-jobs";
import { writeFileAtomic, writeJsonFileAtomic } from "../atomic-file.js";

const MAX_WAITING = 200;
const MAX_REMEMBERED = 500;
const FIRST_RETRY_MS = 30_000;
const LONGEST_RETRY_MS = 15 * 60_000;
/** A plan's usage goes down by itself, and nothing says when. */
const LOOK_AGAIN_MS = 60_000;

const KeptJobSchema = QueuedJobSchema.extend({
  /** Goes up when a start was cut off, so the next one is not mistaken for it. */
  attempt: z.number().int().default(0),
});
export type KeptJob = z.infer<typeof KeptJobSchema>;

const QueueFileSchema = z.object({
  paused: z.boolean().default(false),
  jobs: z.array(KeptJobSchema).default([]),
  /** Jobs that left the queue, so an app that sends one again can't start it twice. */
  taken: z.array(z.string()).default([]),
});
type QueueFile = z.infer<typeof QueueFileSchema>;

/** A start that was cut off and left no agent behind, so the job may start afresh. */
export class StartCutOffError extends Error {}

export interface JobQueueBoard {
  readonly ready: boolean;
  watch(listener: () => void): () => void;
}

export interface JobQueueOptions {
  gangerHome: string;
  serverId: string;
  logger: Pick<Logger, "warn">;
  board: JobQueueBoard;
  /** Every agent that counts for the slots, and those that say which parts of a plan are done. */
  agents: () => Promise<readonly BoardAgent[]>;
  policy: () => Promise<RunnerPolicy>;
  /** Starts the job once however often it is asked, and resolves when its agent is there. */
  startJob: (job: KeptJob) => Promise<void>;
  now?: () => number;
}

/**
 * Planned jobs and the pause on new ones. A job starts once the parts it waits for are done, a
 * slot is free and its agent's plan has room, whether or not an app is open.
 */
export class JobQueue {
  private readonly file: string;
  private state: QueueFile = { paused: false, jobs: [], taken: [] };
  private saving: Promise<void> = Promise.resolve();
  private readonly listeners = new Set<() => void>();
  private readonly starting = new Map<string, Promise<void>>();
  /** Started, but the board has not shown the agent yet; it holds its slot meanwhile. */
  private readonly arriving = new Map<string, number>();
  private readonly retries = new Map<string, { at: number; wait: number }>();
  private stopWatching: (() => void) | null = null;
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private looking: Promise<void> | null = null;
  private lookAgain = false;

  constructor(private readonly options: JobQueueOptions) {
    this.file = path.join(options.gangerHome, "job-queue.json");
  }

  async load(): Promise<void> {
    const text = await readFile(this.file, "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (text === null) return;
    try {
      this.state = QueueFileSchema.parse(JSON.parse(text));
    } catch (error) {
      // Not knowing whether the user paused new jobs, holding them is the safe reading.
      this.state = { paused: true, jobs: [], taken: [] };
      this.options.logger.warn({ err: error }, "The job queue could not be read, so it is paused");
      await writeFileAtomic(`${this.file}.unreadable`, text);
    }
  }

  start(): void {
    this.running = true;
    this.follow();
  }

  async stop(): Promise<void> {
    this.running = false;
    this.follow();
    await this.saving;
  }

  get paused(): boolean {
    return this.state.paused;
  }

  view(): JobQueueState {
    return { paused: this.state.paused, jobs: this.state.jobs };
  }

  observe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async add(jobs: readonly WaitingJob[]): Promise<KeptJob[]> {
    const known = new Set([...this.state.taken, ...this.state.jobs.map((job) => job.id)]);
    const added: KeptJob[] = [];
    for (const job of jobs) {
      if (known.has(job.id)) continue;
      known.add(job.id);
      added.push({
        ...job,
        serverId: this.options.serverId,
        agentId: randomUUID(),
        error: null,
        attempt: 0,
      });
    }
    if (this.state.jobs.length + added.length > MAX_WAITING) {
      throw new Error("Too many jobs are waiting already.");
    }
    if (added.length > 0) await this.change({ jobs: [...this.state.jobs, ...added] });
    return added;
  }

  /** Takes a waiting job out, and the jobs that waited for it no longer do. */
  async remove(id: string): Promise<boolean> {
    // One that is starting already has an agent on the way, which the user can stop instead.
    if (this.starting.has(id)) await this.starting.get(id);
    const job = this.state.jobs.find((entry) => entry.id === id);
    if (!job) return false;
    await this.change({
      ...this.without(job),
      jobs: this.state.jobs
        .filter((entry) => entry !== job)
        .map((entry) =>
          entry.planId === job.planId && entry.after.includes(job.part)
            ? Object.assign({}, entry, { after: entry.after.filter((part) => part !== job.part) })
            : entry,
        ),
    });
    return true;
  }

  async setPaused(paused: boolean): Promise<void> {
    if (this.state.paused !== paused) await this.change({ paused });
  }

  /** Resolves once everything that may start now has started or failed to. */
  async settled(): Promise<void> {
    while (this.looking || this.starting.size > 0) {
      await this.looking;
      await Promise.all(this.starting.values());
    }
  }

  private without(job: KeptJob): Pick<QueueFile, "jobs" | "taken"> {
    return {
      jobs: this.state.jobs.filter((entry) => entry.id !== job.id),
      taken: [...this.state.taken, job.id].slice(-MAX_REMEMBERED),
    };
  }

  private async change(patch: Partial<QueueFile>): Promise<void> {
    this.state = { ...this.state, ...patch };
    this.follow();
    for (const listener of this.listeners) listener();
    const saved = this.saving.then(() => writeJsonFileAtomic(this.file, this.state));
    this.saving = saved.catch((error: unknown) =>
      this.options.logger.warn({ err: error }, "The job queue could not be saved"),
    );
    await saved;
  }

  private follow(): void {
    const wanted = this.running && !this.state.paused && this.state.jobs.length > 0;
    if (!wanted) {
      this.stopWatching?.();
      this.stopWatching = null;
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
      return;
    }
    if (!this.stopWatching) {
      this.stopWatching = this.options.board.watch(() => this.look());
      this.timer = setInterval(() => this.look(), LOOK_AGAIN_MS);
      this.timer.unref();
    }
    this.look();
  }

  private look(): void {
    if (this.looking) {
      this.lookAgain = true;
      return;
    }
    this.lookAgain = false;
    this.looking = this.startReady()
      .catch((error: unknown) =>
        this.options.logger.warn({ err: error }, "Could not look for jobs to start"),
      )
      .finally(() => {
        this.looking = null;
        if (this.lookAgain) this.look();
      });
  }

  private async startReady(): Promise<void> {
    if (!this.mayStart()) return;
    const [agents, policy] = await Promise.all([this.options.agents(), this.options.policy()]);
    // The user may have paused new jobs while the plan's usage was read.
    if (!this.mayStart()) return;
    const now = this.now();
    for (const agent of agents) this.arriving.delete(agent.id);
    for (const [id, until] of this.arriving) if (until < now) this.arriving.delete(id);
    const waiting = this.state.jobs.filter(
      (job) => !this.starting.has(job.id) && (this.retries.get(job.id)?.at ?? 0) <= now,
    );
    const maxRunning = policy.maxRunning - this.starting.size - this.arriving.size;
    for (const job of readyWaitingJobs(waiting, agents, { ...policy, maxRunning })) {
      const queued = waiting.find((entry) => entry.id === job.id);
      if (queued) this.begin({ ...queued, provider: job.provider });
    }
  }

  private mayStart(): boolean {
    return this.running && !this.state.paused && this.options.board.ready;
  }

  private begin(job: KeptJob): void {
    const started = this.run(job).finally(() => {
      this.starting.delete(job.id);
      this.look();
    });
    this.starting.set(job.id, started);
  }

  private async run(job: KeptJob): Promise<void> {
    try {
      // The agent it starts with is kept, because a second try must ask for the very same thing.
      if (this.state.jobs.find((entry) => entry.id === job.id)?.provider !== job.provider) {
        await this.put(job);
      }
      await this.options.startJob(job);
      this.retries.delete(job.id);
      this.arriving.set(job.agentId, this.now() + LOOK_AGAIN_MS);
      await this.change(this.without(job));
    } catch (error) {
      // Stopping the daemon cuts a start off. That says nothing about the job.
      if (!this.running) return;
      const last = this.retries.get(job.id)?.wait ?? FIRST_RETRY_MS / 2;
      const wait = Math.min(last * 2, LONGEST_RETRY_MS);
      this.retries.set(job.id, { at: this.now() + wait, wait });
      this.options.logger.warn({ err: error, jobId: job.id }, "A planned job did not start");
      const message = error instanceof Error ? error.message : String(error);
      const fresh =
        error instanceof StartCutOffError
          ? { attempt: job.attempt + 1, agentId: randomUUID() }
          : {};
      await this.put({ ...job, ...fresh, error: message }).catch(() => undefined);
    }
  }

  private put(job: KeptJob): Promise<void> {
    return this.change({
      jobs: this.state.jobs.map((entry) =>
        entry.id === job.id ? { ...job, after: entry.after } : entry,
      ),
    });
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }
}
