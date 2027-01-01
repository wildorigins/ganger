import type { DaemonClient } from "@ganger/client/internal/daemon-client";
import type { AgentManager } from "../agent/agent-manager.js";
import { chatEntries, type ChatRow } from "./chat-entries.js";
import type { PhoneStream } from "./phone-stream.js";
import type { PhoneChatEntry } from "./phone-types.js";

const FIRST_ROWS = 200;
/** Past this many the chat starts over from its last ones, so a long job stays light. */
const MOST_ROWS = 2000;
const WAIT_MS = 250;
const EVENT_BYTES = 256 * 1024;

export interface ChatSource {
  client: () => Promise<DaemonClient>;
  agentManager: Pick<AgentManager, "subscribe" | "fetchTimeline" | "getAgent">;
}

interface Page {
  epoch: string;
  rows: ChatRow[];
}

/**
 * The chat of the one job a phone has open. It reads the chat again after something happened in
 * it, and sends only the entries that changed.
 */
export class ChatFeed {
  private readonly sent = new Map<string, string>();
  private epoch: string | null = null;
  private from = 0;
  private timer: NodeJS.Timeout | null = null;
  private sending = false;
  private again = false;
  private closed = false;
  private readonly unsubscribe: () => void;

  constructor(
    readonly jobId: string,
    private readonly cwd: string,
    private readonly stream: PhoneStream,
    private readonly source: ChatSource,
    private readonly onError: (error: unknown) => void,
  ) {
    this.unsubscribe = source.agentManager.subscribe(
      (event) => {
        if (event.type === "agent_stream" || event.type === "agent_state") this.soon();
      },
      { agentId: jobId, replayState: false },
    );
    stream.onCaughtUp(() => {
      if (this.again) this.soon();
    });
  }

  close(): void {
    this.closed = true;
    this.unsubscribe();
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  soon(): void {
    if (this.closed || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.send();
    }, WAIT_MS);
    this.timer.unref();
  }

  async send(): Promise<void> {
    if (this.sending || this.stream.isBehind) {
      this.again = true;
      return;
    }
    this.sending = true;
    this.again = false;
    try {
      const page = await this.read();
      if (!this.closed) this.tell(page);
    } catch (error) {
      if (!this.closed) this.onError(error);
    } finally {
      this.sending = false;
      if (this.again && !this.stream.isBehind) this.soon();
    }
  }

  private async read(): Promise<Page> {
    const { agentManager } = this.source;
    if (this.epoch !== null && agentManager.getAgent(this.jobId)) {
      const page = agentManager.fetchTimeline(this.jobId, {
        direction: "after",
        cursor: { epoch: this.epoch, seq: Math.max(0, this.from - 1) },
        limit: 0,
      });
      const isSame = page.epoch === this.epoch && !page.reset && !page.gap;
      if (isSame && page.rows.length <= MOST_ROWS) return { epoch: page.epoch, rows: page.rows };
    }
    // Reading through a session loads the chat of an agent that is not running.
    const client = await this.source.client();
    const page = await client.fetchAgentTimeline(this.jobId, {
      direction: "tail",
      limit: FIRST_ROWS,
      projection: "projected",
    });
    if (page.error) throw new Error(page.error);
    this.epoch = null;
    return { epoch: page.epoch, rows: page.entries as ChatRow[] };
  }

  private tell(page: Page): void {
    const entries = chatEntries(page.rows, this.cwd);
    const keys = new Set(entries.map((entry) => entry.key));
    const reset = this.epoch !== page.epoch || [...this.sent.keys()].some((key) => !keys.has(key));
    if (reset) {
      this.sent.clear();
      this.epoch = page.epoch;
      this.from = page.rows[0]?.seqStart ?? 0;
    }
    const changed: { entry: PhoneChatEntry; text: string }[] = [];
    for (const entry of entries) {
      const text = JSON.stringify(entry);
      if (this.sent.get(entry.key) === text) continue;
      this.sent.set(entry.key, text);
      changed.push({ entry, text });
    }
    if (!reset && changed.length === 0) return;
    let batch: PhoneChatEntry[] = [];
    let bytes = 0;
    let first = reset;
    const flush = () => {
      this.stream.event("chat", { id: this.jobId, reset: first, entries: batch });
      first = false;
      batch = [];
      bytes = 0;
    };
    for (const { entry, text } of changed) {
      const size = Buffer.byteLength(text);
      if (batch.length > 0 && bytes + size > EVENT_BYTES) flush();
      batch.push(entry);
      bytes += size;
    }
    if (batch.length > 0 || first) flush();
  }
}
