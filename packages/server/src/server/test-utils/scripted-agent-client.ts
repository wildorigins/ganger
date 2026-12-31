import { randomUUID } from "node:crypto";
import type {
  AgentClient,
  AgentPermissionRequest,
  AgentPermissionResponse,
  AgentRunOptions,
  AgentSession,
  AgentSessionConfig,
  AgentStreamEvent,
  AgentTimelineItem,
} from "../agent/agent-sdk-types.js";
import { createTestAgentClient } from "./fake-agent-client.js";

/** One turn, played by the test. It ends when the script returns, fails or is interrupted. */
export interface ScriptedTurn {
  prompt: string;
  cwd: string;
  say(text: string): void;
  item(item: AgentTimelineItem): void;
  /** Asks the user, and resolves with the answer. */
  ask(request: Partial<AgentPermissionRequest>): Promise<AgentPermissionResponse>;
  /** Waits until someone stops the turn. */
  hold(): Promise<never>;
}

export type TurnScript = (turn: ScriptedTurn) => Promise<void> | void;

/**
 * An agent whose turns the test writes: what it says, which files it changes, what it asks. The
 * shared fake covers the rest of a provider.
 */
export function createScriptedAgentClient(provider: string, script: TurnScript): AgentClient {
  const base = createTestAgentClient(provider);
  const play = async (opening: Promise<AgentSession>, cwd: string) =>
    new ScriptedSession(await opening, provider, cwd, script).session();
  return Object.assign(Object.create(base) as AgentClient, {
    createSession: (config: AgentSessionConfig, context?: never) =>
      play(base.createSession(config, context), config.cwd),
    resumeSession: (
      handle: Parameters<AgentClient["resumeSession"]>[0],
      overrides?: Partial<AgentSessionConfig>,
      context?: never,
    ) => play(base.resumeSession(handle, overrides, context), overrides?.cwd ?? ""),
  });
}

class ScriptedSession {
  private readonly subscribers = new Set<(event: AgentStreamEvent) => void>();
  private readonly history: AgentStreamEvent[] = [];
  private turnId: string | null = null;
  private stop: () => void = () => undefined;
  private pending: {
    request: AgentPermissionRequest;
    answer: (r: AgentPermissionResponse) => void;
  }[] = [];

  constructor(
    private readonly base: AgentSession,
    private readonly provider: string,
    private readonly cwd: string,
    private readonly script: TurnScript,
  ) {}

  session(): AgentSession {
    const history = this.history;
    return Object.assign(this.base, {
      subscribe: (callback: (event: AgentStreamEvent) => void) => {
        this.subscribers.add(callback);
        return () => {
          this.subscribers.delete(callback);
        };
      },
      startTurn: async (prompt: unknown, options?: AgentRunOptions) => {
        const turnId = randomUUID();
        this.turnId = turnId;
        const text = typeof prompt === "string" ? prompt : JSON.stringify(prompt);
        void this.play(text, turnId, options?.clientMessageId);
        return { turnId };
      },
      interrupt: async () => this.stop(),
      getPendingPermissions: () => this.pending.map((entry) => entry.request),
      respondToPermission: async (requestId: string, response: AgentPermissionResponse) => {
        const found = this.pending.find((entry) => entry.request.id === requestId);
        this.pending = this.pending.filter((entry) => entry !== found);
        if (!found) return;
        this.emit({
          type: "permission_resolved",
          provider: this.provider,
          requestId,
          resolution: response,
        });
        found.answer(response);
      },
      async *streamHistory() {
        yield* history;
      },
    });
  }

  private emit(event: AgentStreamEvent): void {
    if (event.type === "timeline") this.history.push(event);
    const tagged = this.turnId ? { ...event, turnId: this.turnId } : event;
    for (const subscriber of this.subscribers) subscriber(tagged);
  }

  private async play(prompt: string, turnId: string, clientMessageId?: string): Promise<void> {
    const { provider } = this;
    await new Promise((resolve) => setImmediate(resolve));
    this.emit({ type: "turn_started", provider });
    const echo = clientMessageId ? { clientMessageId } : {};
    this.turn(prompt).item({ type: "user_message", text: prompt, ...echo });
    const stopped = new Promise<"stopped">((resolve) => {
      this.stop = () => resolve("stopped");
    });
    const done = Promise.resolve(this.script(this.turn(prompt))).then(
      () => null,
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );
    const outcome = await Promise.race([done, stopped]);
    if (this.turnId !== turnId) return;
    this.pending = [];
    if (outcome === "stopped") {
      this.emit({ type: "turn_canceled", provider, reason: "interrupted" });
    } else if (outcome) this.emit({ type: "turn_failed", provider, error: outcome });
    else
      this.emit({ type: "turn_completed", provider, usage: { inputTokens: 1, outputTokens: 1 } });
    this.turnId = null;
  }

  private turn(prompt: string): ScriptedTurn {
    const { provider } = this;
    const item = (entry: AgentTimelineItem) =>
      this.emit({ type: "timeline", provider, item: entry });
    return {
      prompt,
      cwd: this.cwd,
      item,
      say: (text) => item({ type: "assistant_message", text }),
      hold: () => new Promise<never>(() => undefined),
      ask: (request) =>
        new Promise((answer) => {
          const full: AgentPermissionRequest = {
            id: randomUUID(),
            provider,
            name: "Bash",
            kind: "tool",
            input: {},
            ...request,
          };
          this.pending.push({ request: full, answer });
          this.emit({ type: "permission_requested", provider, request: full });
        }),
    };
  }
}
