import type { Logger } from "pino";
import { z } from "zod";
import type { DaemonClient } from "@ganger/client/internal/daemon-client";
import type { UsageReportEntry } from "@ganger/protocol/messages";
import { usedPercent } from "@ganger/protocol/planned-jobs";
import type { AgentManager } from "../agent/agent-manager.js";
import type { JobBoard } from "../jobs/job-board.js";
import type { JobRecord } from "../jobs/job-records.js";
import type { QueueRuntime } from "../jobs/queue-runtime.js";
import type { IncomingStream, LinkSocket } from "../linked-devices/link-socket.js";
import { ChatFeed } from "./chat-feed.js";
import { JobActions } from "./job-actions.js";
import { JobView } from "./job-view.js";
import { PhoneAlerts } from "./phone-alerts.js";
import { PhoneDirectory } from "./phone-directory.js";
import { PhonePlans } from "./phone-plans.js";
import { PhoneStream } from "./phone-stream.js";
import { clip, PhoneError } from "./phone-types.js";
import { joinPreview, previewPort, type PreviewDeps } from "./preview.js";
import type { OpenForms } from "./questions.js";

const API_VERSION = 1;
const SNAPSHOT_MS = 300;
const DIRECTORY_MS = 30_000;
const MAX_STREAMS_PER_PHONE = 8;
const MAX_PREVIEWS = 64;
const HISTORY_OUTCOMES = new Set([
  "merged",
  "merged_after_changes",
  "not_kept",
  "thrown_away",
  "stopped",
  "stopped_at_limit",
  "finished",
]);

const id = z.string().min(1).max(256);
const text = z.string().trim().min(1).max(200_000);
const JobParams = z.object({ id });
const CommentParams = z.object({
  path: z.string().min(1).max(4096),
  line: z.number().int().positive(),
  side: z.enum(["new", "old"]),
  quote: z.string().max(20_000).default(""),
  text,
});

export interface PhonesOptions {
  link: LinkSocket;
  serverId: string;
  client: () => Promise<DaemonClient>;
  agentManager: AgentManager;
  board: JobBoard;
  queue: QueueRuntime;
  record: (agentId: string) => JobRecord | null;
  stoppedBecause: (agentId: string) => string | null;
  writeRefusal: (agentId: string) => string | null;
  /** The job went to another PC, which lists it now. */
  hasLeft: (agentId: string) => boolean;
  holdUntil: (agentId: string, host: string) => number | null;
  ownPorts: () => readonly number[];
  name: () => string;
  logger: Logger;
}

type Method = (params: unknown, session: PhoneSession) => Promise<object>;

/** Ganger's side of the phone app: its streams, the previews it shows and its notifications. */
export class Phones {
  readonly alerts: PhoneAlerts;
  private readonly sessions = new Set<PhoneSession>();
  private readonly forms: OpenForms = new Map();
  private readonly view: JobView;
  private readonly actions: JobActions;
  private readonly directory: PhoneDirectory;
  private readonly plans: PhonePlans;
  private readonly preview: PreviewDeps;
  private readonly methods: Record<string, Method>;
  private previews = 0;
  private stopWatching: (() => void)[] = [];
  private timer: NodeJS.Timeout | null = null;
  private directoryTimer: NodeJS.Timeout | null = null;

  constructor(private readonly options: PhonesOptions) {
    const { board, client, logger, queue } = options;
    this.directory = new PhoneDirectory({
      client,
      serverId: options.serverId,
      lastProjectName: () =>
        board
          .jobs()
          .reduce<ReturnType<JobBoard["jobs"]>[number] | null>(
            (last, job) => (last && last.createdAt >= job.createdAt ? last : job),
            null,
          )?.projectName ?? null,
      onError: (error) => logger.warn({ err: error }, "Could not read the projects for a phone"),
    });
    this.view = new JobView({
      board,
      queue: queue.queue,
      record: options.record,
      stoppedBecause: options.stoppedBecause,
      lastItem: (agentId) => this.lastItem(agentId),
      holdUntil: options.holdUntil,
      forms: this.forms,
    });
    this.actions = new JobActions({
      client,
      agentManager: options.agentManager,
      board,
      queue,
      writeRefusal: options.writeRefusal,
      forms: this.forms,
      changed: this.changed,
      logger,
    });
    this.plans = new PhonePlans({
      client,
      queue: queue.queue,
      directory: this.directory,
      tell: (deviceId, plan) => {
        for (const session of this.sessions) {
          if (session.stream.deviceId === deviceId) session.stream.event("plan", plan);
        }
      },
      logger,
    });
    this.alerts = new PhoneAlerts({
      link: options.link,
      board,
      view: this.view,
      agents: () => this.directory.current().agents,
    });
    this.preview = {
      client,
      timeline: (agentId) =>
        options.agentManager.getAgent(agentId) ? options.agentManager.getTimeline(agentId) : [],
      ownPorts: options.ownPorts,
    };
    this.methods = this.buildMethods();
  }

  start(): void {
    this.options.link.handle("phone", (stream) => this.accept(stream));
    this.options.link.handle("preview", (stream) => void this.acceptPreview(stream));
    this.alerts.start();
  }

  stop(): void {
    this.alerts.stop();
    for (const session of this.sessions) session.stream.close();
  }

  /** Something the board itself does not tell changed, such as an agent that waits no longer. */
  readonly changed = (): void => {
    this.alerts.soon();
    this.soon();
  };

  private accept({ deviceId, socket }: IncomingStream): void {
    const own = [...this.sessions].filter((session) => session.stream.deviceId === deviceId);
    // A phone that lost the link opens a new stream before this PC notices the old one is dead.
    if (own.length >= MAX_STREAMS_PER_PHONE) own[0]!.stream.close();
    const stream = new PhoneStream(deviceId, socket, this.options.logger);
    const session: PhoneSession = { stream, chat: null, opened: 0, snapshot: null };
    this.sessions.add(session);
    this.follow();
    stream.onClose(() => {
      session.chat?.close();
      session.chat = null;
      this.sessions.delete(session);
      this.follow();
    });
    stream.onCaughtUp(() => this.soon());
    stream.event("hello", { version: API_VERSION, name: this.options.name() });
    for (const plan of this.plans.ready(deviceId)) stream.event("plan", plan);
    stream.serve((method, params) => this.answer(session, method, params));
    void this.directory.refresh().finally(() => this.soon());
  }

  private async answer(
    session: PhoneSession,
    method: string,
    params: Record<string, unknown>,
  ): Promise<object> {
    const run = Object.hasOwn(this.methods, method) ? this.methods[method] : undefined;
    if (!run) throw new PhoneError("not_supported", `This PC does not know ${clip(method, 64)}`);
    await this.options.board.whenReady();
    try {
      return await run(params, session);
    } catch (error) {
      if (error instanceof z.ZodError) {
        const [issue] = error.issues;
        throw new PhoneError("failed", `${issue?.path.join(".")}: ${issue?.message}`);
      }
      throw error;
    } finally {
      this.soon();
    }
  }

  private buildMethods(): Record<string, Method> {
    const { actions, options, plans } = this;
    const { queue } = options;
    const job = <T extends object | void>(run: (jobId: string) => Promise<T>): Method => {
      return async (params) => (await run(JobParams.parse(params).id)) ?? {};
    };
    return {
      "job.open": (params, session) => this.openJob(JobParams.parse(params).id, session),
      "job.close": async (params, session) => {
        if (session.chat?.jobId === JobParams.parse(params).id) {
          session.opened += 1;
          session.chat.close();
          session.chat = null;
        }
        return {};
      },
      "job.message": async (params) => {
        const input = JobParams.extend({ text }).parse(params);
        await actions.message(input.id, input.text);
        return {};
      },
      "job.answer": async (params) => {
        const input = JobParams.extend({
          requestId: id,
          optionId: z.string().max(256).optional(),
          text: z.string().max(200_000).optional(),
        }).parse(params);
        await actions.answer(input.id, input.requestId, input);
        return {};
      },
      "network.answer": async (params) => {
        const input = JobParams.extend({
          requestId: id,
          answer: z.enum(["deny", "once", "always"]),
        }).parse(params);
        await actions.answerNetwork(input.id, input.requestId, input.answer);
        return {};
      },
      "job.changes": job((jobId) => actions.changes(jobId)),
      "job.diff": (params) => {
        const input = JobParams.extend({ path: z.string().min(1).max(4096) }).parse(params);
        return actions.fileDiff(input.id, input.path);
      },
      "job.review": job((jobId) => actions.review(jobId)),
      "job.sendBack": async (params) => {
        const comments = z.array(CommentParams).min(1).max(200);
        const input = JobParams.extend({ comments }).parse(params);
        await actions.sendBack(input.id, input.comments);
        return {};
      },
      "job.merge": job((jobId) => actions.merge(jobId)),
      "job.handOff": async (params) => {
        const input = JobParams.extend({ agent: id }).parse(params);
        await actions.handOff(input.id, input.agent);
        return {};
      },
      "job.checkpoints": job((jobId) => actions.checkpoints(jobId)),
      "job.restore": async (params) => {
        const input = JobParams.extend({ checkpointId: id }).parse(params);
        await actions.restore(input.id, input.checkpointId);
        return {};
      },
      "job.stop": job((jobId) => actions.stop(jobId)),
      "job.remove": job((jobId) => actions.remove(jobId)),
      "jobs.stopAll": async () => ({ stopped: await queue.stopAll() }),
      "jobs.pause": async (params) => {
        await queue.queue.setPaused(z.object({ paused: z.boolean() }).parse(params).paused);
        return {};
      },
      "jobs.history": (params) => this.history(params),
      "jobs.new": (params, session) => {
        const input = z
          .object({ text, project: id, agent: id, split: z.boolean().default(false) })
          .parse(params);
        return plans.newJob(session.stream.deviceId, input);
      },
      "plan.start": async (params, session) => {
        const { planId } = z.object({ planId: id }).parse(params);
        await plans.startPlan(session.stream.deviceId, planId);
        return {};
      },
      "plan.discard": async (params, session) => {
        const { planId } = z.object({ planId: id }).parse(params);
        plans.discard(session.stream.deviceId, planId);
        return {};
      },
      "limits.get": () => this.limits(),
    };
  }

  private async openJob(jobId: string, session: PhoneSession): Promise<object> {
    const { board, logger } = this.options;
    session.chat?.close();
    session.chat = null;
    session.opened += 1;
    const turn = session.opened;
    const { agents } = this.directory.current();
    const job = this.view.find(jobId, agents);
    if (!job) throw new PhoneError("not_found", "There is no such job here");
    const entry = board.conversations().find((candidate) => candidate.id === jobId);
    if (!entry) {
      setImmediate(() => session.stream.event("chat", { id: jobId, reset: true, entries: [] }));
      return { job, preview: null, canMessage: false };
    }
    // A chat's folder can be the whole home folder, so what listens in it is not the chat's own.
    const port = job.chat
      ? null
      : await previewPort(entry, this.preview).catch((error: unknown) => {
          logger.warn({ err: error, agentId: jobId }, "Could not tell a job's preview");
          return null;
        });
    // Another job may have been opened while the preview was looked up.
    if (session.opened === turn && !session.stream.isClosed) {
      const chat = new ChatFeed(jobId, entry.agent.cwd, session.stream, this.options, (error) =>
        logger.warn({ err: error, agentId: jobId }, "Could not read a chat for a phone"),
      );
      session.chat = chat;
      setImmediate(() => void chat.send());
    }
    return {
      job,
      preview: port === null ? null : { port, url: `http://localhost:${port}/` },
      canMessage: this.actions.canMessage(entry),
    };
  }

  private async history(params: unknown): Promise<object> {
    const input = z
      .object({
        query: z.string().max(500).default(""),
        limit: z.number().int().positive().max(200).default(50),
      })
      .parse(params);
    const client = await this.options.client();
    const jobs = await client.listJobs(input.query ? { query: input.query } : {});
    return {
      jobs: jobs
        .filter(
          (job) =>
            job.archived && HISTORY_OUTCOMES.has(job.outcome) && !this.options.hasLeft(job.agentId),
        )
        .slice(0, input.limit)
        .map((job) => ({
          id: job.agentId,
          title: clip(job.title ?? "Untitled job", 300),
          project: job.projectName ?? "",
          agent: job.provider,
          outcome: job.outcome,
          finishedAt: job.finishedAt,
        })),
    };
  }

  private async limits(): Promise<object> {
    const client = await this.options.client();
    const { reports } = await client.listUsageReports();
    return { limits: reports.flatMap(limitsOf) };
  }

  private lastItem(agentId: string) {
    const { agentManager } = this.options;
    if (!agentManager.getAgent(agentId)) return null;
    const { rows } = agentManager.fetchTimeline(agentId, { direction: "tail", limit: 1 });
    return rows.at(-1)?.item ?? null;
  }

  private follow(): void {
    const { agentManager, board, queue } = this.options;
    if (this.sessions.size === 0) {
      for (const stop of this.stopWatching) stop();
      this.stopWatching = [];
      if (this.timer) clearTimeout(this.timer);
      if (this.directoryTimer) clearInterval(this.directoryTimer);
      this.timer = null;
      this.directoryTimer = null;
      return;
    }
    if (this.stopWatching.length > 0) return;
    this.stopWatching = [
      board.watch(() => this.soon()),
      queue.queue.observe(() => this.soon()),
      agentManager.subscribe(
        (event) => {
          if (event.type === "agent_stream") this.soon();
        },
        { replayState: false },
      ),
    ];
    this.directoryTimer = setInterval(() => {
      void this.directory.refresh().then((isNew) => {
        if (isNew) this.soon();
        return undefined;
      });
    }, DIRECTORY_MS);
    this.directoryTimer.unref();
  }

  private soon(): void {
    if (this.timer || this.sessions.size === 0) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.tell();
    }, SNAPSHOT_MS);
    this.timer.unref();
  }

  private tell(): void {
    if (!this.options.board.ready) return;
    const snapshot = this.view.snapshot(this.directory.current());
    const { at: _at, ...content } = snapshot;
    const said = JSON.stringify(content);
    for (const session of this.sessions) {
      // One that is behind gets the newest list once it has caught up, not each on the way.
      if (session.snapshot === said || session.stream.isBehind) continue;
      session.snapshot = said;
      session.stream.event("snapshot", snapshot);
    }
  }

  private async acceptPreview({ first, socket }: IncomingStream): Promise<void> {
    const { board, logger } = this.options;
    const wanted = z.object({ job: id, port: z.number().int().min(1).max(65535) }).safeParse(first);
    if (!wanted.success || this.previews >= MAX_PREVIEWS) {
      socket.destroy();
      return;
    }
    this.previews += 1;
    // Held for as long as the stream lasts, so the board is there for the next one at once.
    const release = board.watch(() => undefined);
    socket.once("close", () => {
      this.previews -= 1;
      release();
    });
    try {
      await this.options.board.whenReady();
      const entry = board.jobs().find((job) => job.id === wanted.data.job);
      const port = entry ? await previewPort(entry, this.preview) : null;
      if (port !== wanted.data.port) {
        socket.destroy();
        return;
      }
      await joinPreview(socket, port);
    } catch (error) {
      logger.debug({ err: error }, "A preview could not be reached");
      socket.destroy();
    }
  }
}

interface PhoneSession {
  stream: PhoneStream;
  /** The one job that is open, with its chat. */
  chat: ChatFeed | null;
  /** Counts the jobs opened, so one that answers late can't replace a newer one. */
  opened: number;
  /** The last snapshot sent, without its time. */
  snapshot: string | null;
}

function limitsOf(entry: UsageReportEntry): object[] {
  const report =
    entry.report.status === "available" ? entry.report : (entry.lastSuccessful?.report ?? null);
  return (report?.windows ?? []).flatMap((window) => {
    const percent = usedPercent(window);
    if (percent === null) return [];
    return [
      {
        agent: entry.sourceId,
        name: entry.sourceLabel,
        label: window.label,
        percent: Math.round(percent),
        resetsAt: window.resetsAt ? new Date(window.resetsAt).toISOString() : null,
      },
    ];
  });
}
