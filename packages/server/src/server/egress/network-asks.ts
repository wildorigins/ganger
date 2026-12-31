import net from "node:net";

import { normalizeHostPattern } from "./allow-list.js";

/** How the user answered; `dismissed` when the question went away without an answer. */
export type NetworkAnswer = "once" | "always" | "deny" | "dismissed";

export interface NetworkAsksOptions {
  /** Shows the question in the agent's chat. Null when it has no chat the user sees. */
  raise: (
    agentId: string,
    host: string,
    onAnswer: (answer: NetworkAnswer) => Promise<void>,
  ) => { withdraw: () => void } | null;
  /** Puts the address on the user's list. */
  allowAlways: (host: string) => Promise<void>;
  /** Whether the agent has a turn running, which an answer given now lasts for. */
  isWorking: (agentId: string) => boolean;
  /** The agent began or stopped waiting for an answer. */
  onHoldChanged?: (agentId: string) => void;
  holdMs?: number;
  idleGrantMs?: number;
  now?: () => number;
}

interface OpenAsk {
  withdraw: () => void;
  /** Each held request, with when it stops waiting. */
  waiting: Map<(allowed: boolean) => void, number>;
  /** A request ran out of time: later ones are refused at once, not held again. */
  lapsed: boolean;
}

/** Shorter than the two minutes Claude Code gives a command, so the refusal still reaches it. */
const HOLD_MS = 60_000;
const IDLE_GRANT_MS = 10 * 60_000;
const MAX_OPEN_PER_AGENT = 3;
const MAX_WAITING_PER_ASK = 32;

/**
 * Addresses the user is never asked about: this PC's own, whose services are not the network's,
 * and names that are not plain host names. They are refused as before.
 */
export function canAskFor(host: string): boolean {
  if (host.length > 253 || host.includes("*") || normalizeHostPattern(host) !== host) return false;
  if (host === "localhost" || host.endsWith(".localhost")) return false;
  if (net.isIPv6(host)) return !/^(::|::1|::ffff:.*|fe[89ab].*)$/.test(host);
  // Every form a resolver reads as an IPv4 address, such as 127.1 and 0x7f000001.
  const last = host.split(".").at(-1) ?? "";
  if (/^(\d+|0x[0-9a-f]*)$/.test(last)) {
    return net.isIPv4(host) && !/^(0|127|169\.254)\./.test(host);
  }
  return true;
}

/**
 * Asks the user about addresses that are not on the list, one question per agent and address, and
 * holds the agent's requests while it waits. An answer given after the hold still counts for the
 * next try.
 */
export class NetworkAsks {
  private readonly open = new Map<string, Map<string, OpenAsk>>();
  private readonly refused = new Map<string, Set<string>>();
  /** Allow once: until the turn it was given in ends, or for a few minutes when none was running. */
  private readonly granted = new Map<string, Map<string, { until: number | null }>>();
  private readonly holdMs: number;
  private readonly idleGrantMs: number;
  private readonly now: () => number;

  constructor(private readonly options: NetworkAsksOptions) {
    this.holdMs = options.holdMs ?? HOLD_MS;
    this.idleGrantMs = options.idleGrantMs ?? IDLE_GRANT_MS;
    this.now = options.now ?? Date.now;
  }

  isGranted(agentId: string, host: string): boolean {
    const grant = this.granted.get(agentId)?.get(host);
    return grant !== undefined && (grant.until === null || grant.until > this.now());
  }

  /** Whether the request may go through, once the user has answered or the time is up. */
  async ask(agentId: string, host: string, signal: AbortSignal): Promise<boolean> {
    if (this.isGranted(agentId, host)) return true;
    if (signal.aborted || !canAskFor(host) || this.refused.get(agentId)?.has(host)) return false;
    const ask = this.open.get(agentId)?.get(host) ?? this.start(agentId, host);
    if (!ask || ask.lapsed || ask.waiting.size >= MAX_WAITING_PER_ASK) return false;
    let resolve: (allowed: boolean) => void = () => undefined;
    const promise = new Promise<boolean>((settle) => {
      resolve = settle;
    });
    const leave = () => resolve(false);
    const timer = setTimeout(() => {
      ask.lapsed = true;
      leave();
    }, this.holdMs);
    timer.unref();
    signal.addEventListener("abort", leave, { once: true });
    ask.waiting.set(resolve, this.now() + this.holdMs);
    this.options.onHoldChanged?.(agentId);
    try {
      return await promise;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", leave);
      ask.waiting.delete(resolve);
      this.options.onHoldChanged?.(agentId);
    }
  }

  /** When the agent stops waiting for the answer about an address; null when it does not wait. */
  holdUntil(agentId: string, host: string): number | null {
    const waiting = this.open.get(agentId)?.get(host)?.waiting;
    return waiting?.size ? Math.max(...waiting.values()) : null;
  }

  /** The turn is over, and with it what was allowed for it. */
  turnEnded(agentId: string): void {
    this.granted.delete(agentId);
  }

  /** The agent's chat is gone. */
  forget(agentId: string): void {
    this.granted.delete(agentId);
    this.refused.delete(agentId);
    for (const host of this.open.get(agentId)?.keys() ?? []) {
      this.finish(agentId, host, false)?.withdraw();
    }
  }

  /** The list changed: questions it now answers are taken back. */
  listChanged(hostState: (host: string) => "allowed" | "off" | "unknown"): void {
    for (const [agentId, asks] of this.open) {
      for (const host of asks.keys()) {
        const state = hostState(host);
        if (state !== "unknown") this.finish(agentId, host, state === "allowed")?.withdraw();
      }
    }
  }

  close(): void {
    for (const agentId of this.open.keys()) this.forget(agentId);
  }

  private start(agentId: string, host: string): OpenAsk | null {
    const asks = this.open.get(agentId) ?? new Map<string, OpenAsk>();
    if (asks.size >= MAX_OPEN_PER_AGENT) return null;
    const raised = this.options.raise(agentId, host, (answer) =>
      this.answered(agentId, host, answer),
    );
    if (!raised) return null;
    const ask: OpenAsk = { withdraw: raised.withdraw, waiting: new Map(), lapsed: false };
    asks.set(host, ask);
    this.open.set(agentId, asks);
    return ask;
  }

  private async answered(agentId: string, host: string, answer: NetworkAnswer): Promise<void> {
    if (answer === "always") {
      // Saved first, so a list that can't be saved leaves the question open.
      await this.options.allowAlways(host);
    } else if (answer === "once") {
      const grants = this.granted.get(agentId) ?? new Map<string, { until: number | null }>();
      const working = this.options.isWorking(agentId);
      grants.set(host, { until: working ? null : this.now() + this.idleGrantMs });
      this.granted.set(agentId, grants);
    } else if (answer === "deny") {
      const refused = this.refused.get(agentId) ?? new Set<string>();
      this.refused.set(agentId, refused.add(host));
    }
    this.finish(agentId, host, answer === "once" || answer === "always");
  }

  private finish(agentId: string, host: string, allowed: boolean): OpenAsk | null {
    const asks = this.open.get(agentId);
    const ask = asks?.get(host);
    if (!asks || !ask) return null;
    asks.delete(host);
    if (asks.size === 0) this.open.delete(agentId);
    for (const settle of ask.waiting.keys()) settle(allowed);
    return ask;
  }
}
