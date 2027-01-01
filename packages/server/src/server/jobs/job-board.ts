import { setTimeout as delay } from "node:timers/promises";
import type { Logger } from "pino";
import type { DaemonClient, FetchAgentsEntry } from "@ganger/client/internal/daemon-client";
import { isChatAgent } from "@ganger/protocol/agent-labels";
import {
  boardColumnForAgent,
  jobsBeingReviewed,
  type BoardAgent,
  type BoardColumnId,
} from "@ganger/protocol/board";
import type { AgentSnapshotPayload, SessionOutboundMessage } from "@ganger/protocol/messages";
import { isJobAgent, isOpenChat } from "./job-history.js";
import type { JobRecord } from "./job-records.js";

const READ_MS = 10_000;
const START_MS = 2 * 60_000;

export interface BoardEntry extends BoardAgent {
  agent: AgentSnapshotPayload;
  projectName: string | null;
  /** How its last turn ended; null until one has. */
  lastTurn: JobRecord["lastTurn"];
  /** The user stopped it, and nobody has started it again. */
  stopped: boolean;
  /** Ganger is still checking or reviewing the finished turn. */
  settling: boolean;
}

export interface JobFacts {
  lastTurn(agentId: string): JobRecord["lastTurn"];
  isSettling(agentId: string): boolean;
}

function date(value: string | null | undefined): Date | null {
  return value ? new Date(value) : null;
}

export function boardAgentOf(agent: AgentSnapshotPayload): BoardAgent {
  const lastUserMessageAt = date(agent.lastUserMessageAt);
  const open = agent.activeTurn ?? null;
  const running = agent.activeTurn === undefined && agent.status === "running";
  const idle = !open && !running;
  return {
    id: agent.id,
    status: agent.status,
    turn: idle
      ? { phase: "idle" }
      : { phase: "open", startedAt: open ? date(open.startedAt) : lastUserMessageAt },
    createdAt: new Date(agent.createdAt),
    lastActivityAt: new Date(agent.updatedAt),
    archivedAt: date(agent.archivedAt),
    attentionReason: agent.attentionReason ?? null,
    attentionTimestamp: date(agent.attentionTimestamp),
    pendingPermissionCount: agent.pendingPermissions.length,
    labels: agent.labels,
  };
}

/**
 * Every open agent as the app's Board sees it, for the queue and for phones. It follows the
 * agents only while someone listens.
 */
export class JobBoard {
  private readonly agents = new Map<string, FetchAgentsEntry>();
  /** Agents that went while the first list was still being read, so a page can't bring one back. */
  private readonly gone = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private following: { release: () => void } | null = null;
  private built: BoardEntry[] | null = null;
  ready = false;

  constructor(
    private readonly options: {
      client: () => Promise<DaemonClient>;
      facts: JobFacts;
      logger: Pick<Logger, "warn">;
    },
  ) {}

  watch(listener: () => void): () => void {
    this.listeners.add(listener);
    if (!this.following) this.follow();
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) this.stop();
    };
  }

  /** Resolves once every agent has been read. Until then a job may seem not to exist. */
  async whenReady(): Promise<void> {
    if (this.ready) return;
    let stop = () => undefined as void;
    const read = new Promise<void>((resolve) => {
      stop = this.watch(() => {
        if (this.ready) resolve();
      });
    });
    await Promise.race([read, delay(READ_MS, undefined, { ref: false })]);
    stop();
  }

  /** Something the agents themselves don't tell changed, such as a finished check. */
  readonly touch = (): void => {
    this.built = null;
    for (const listener of this.listeners) listener();
  };

  entries(): readonly BoardEntry[] {
    this.built ??= [...this.agents.values()].map(({ agent, project }) =>
      Object.assign(boardAgentOf(agent), {
        agent,
        projectName: project?.projectName ?? null,
        lastTurn: this.options.facts.lastTurn(agent.id),
        stopped: this.options.facts.lastTurn(agent.id) === "canceled",
        settling: this.options.facts.isSettling(agent.id),
      }),
    );
    return this.built;
  }

  get(agentId: string): BoardEntry | null {
    return this.entries().find((entry) => entry.id === agentId) ?? null;
  }

  jobs(): BoardEntry[] {
    return this.entries().filter((entry) => !entry.archivedAt && isJobAgent(entry.agent));
  }

  /** The jobs and the open chats: everything a phone can open. */
  conversations(): BoardEntry[] {
    return this.entries().filter(
      (entry) => !entry.archivedAt && (isJobAgent(entry.agent) || isOpenChat(entry.agent)),
    );
  }

  /** The column a job is in, where one still being checked or reviewed counts as working. */
  columnOf(entry: BoardEntry, reviewed = jobsBeingReviewed(this.entries())): BoardColumnId {
    const { column } = boardColumnForAgent(entry);
    if (column !== "review" || isChatAgent(entry.labels)) return column;
    // A new agent is idle for a moment before its first turn. It has not finished anything.
    const starting = !entry.lastTurn && Date.now() - entry.createdAt.getTime() < START_MS;
    return starting || entry.settling || reviewed.has(entry.id) ? "working" : column;
  }

  stop(): void {
    this.following?.release();
    this.following = null;
    this.agents.clear();
    this.built = null;
    this.ready = false;
  }

  private follow(): void {
    let released = false;
    const following = {
      release: () => {
        released = true;
      },
    };
    this.following = following;
    const start = async () => {
      const client = await this.options.client();
      if (released) return;
      const subscription = client.observeAgents({ scope: "active", page: { limit: 200 } });
      const unsubscribe = subscription.subscribe({
        snapshot: (snapshot) => {
          this.agents.clear();
          this.gone.clear();
          for (const entry of snapshot.entries) this.agents.set(entry.agent.id, entry);
          void this.readRest(client, snapshot.pageInfo.nextCursor, () => released);
        },
        update: (message) => this.hear(message),
      });
      following.release = () => {
        released = true;
        unsubscribe();
        void subscription.release().catch(() => undefined);
      };
      await subscription.ready;
    };
    void start().catch((error: unknown) => {
      if (released) return;
      this.options.logger.warn({ err: error }, "Could not follow the agents");
    });
  }

  private async readRest(
    client: DaemonClient,
    first: string | null,
    isReleased: () => boolean,
  ): Promise<void> {
    let cursor = first;
    try {
      while (cursor && !isReleased()) {
        const page = await client.fetchAgents({ scope: "active", page: { limit: 200, cursor } });
        for (const entry of page.entries) {
          // An update that came while the page was read is newer than the page.
          const { id } = entry.agent;
          if (!this.agents.has(id) && !this.gone.has(id)) this.agents.set(id, entry);
        }
        cursor = page.pageInfo.nextCursor;
      }
    } catch (error) {
      this.options.logger.warn({ err: error }, "Could not read every agent");
    }
    if (isReleased()) return;
    this.ready = true;
    this.touch();
  }

  private hear(message: SessionOutboundMessage): void {
    if (message.type !== "agent_update") return;
    const { payload } = message;
    if (payload.kind === "remove" || payload.agent.archivedAt) {
      const id = payload.kind === "remove" ? payload.agentId : payload.agent.id;
      this.agents.delete(id);
      if (!this.ready) this.gone.add(id);
    } else {
      const project = payload.project ?? this.agents.get(payload.agent.id)?.project;
      if (project) this.agents.set(payload.agent.id, { agent: payload.agent, project });
    }
    this.touch();
  }
}
