import { randomUUID } from "node:crypto";
import type { Logger } from "pino";
import { OPEN_IN_TERMINAL_LABEL } from "@ganger/protocol/agent-labels";
import type { TerminalManager } from "../../terminal/terminal-manager.js";
import type { AgentManager } from "./agent-manager.js";

export interface TerminalHandoverDeps {
  agentManager: Pick<AgentManager, "handToTerminal" | "returnFromTerminal" | "setLabels">;
  /** Opens the agent if it isn't, so its session can be told. */
  loadAgent: (agentId: string) => Promise<{ cwd: string; workspaceId?: string }>;
  listAgents: () => Promise<
    readonly { id: string; labels?: Record<string, string>; archivedAt?: string | null }[]
  >;
  terminalManager: Pick<
    TerminalManager,
    "createTerminal" | "getTerminal" | "killTerminalAndWait" | "subscribeTerminalsChanged"
  >;
  logger: Logger;
}

/**
 * Moves a chat into its provider's own terminal and back. The agent carries a label with the
 * terminal's id while it is there, so a restarted daemon still knows who may write to the session.
 */
export class TerminalHandover {
  private readonly terminals = new Map<string, string>();
  private readonly moves = new Map<string, Promise<unknown>>();
  private unsubscribe: (() => void) | null = null;

  constructor(private readonly deps: TerminalHandoverDeps) {}

  /** Picks up the chats that were in a terminal, and brings back any whose terminal has gone. */
  async start(): Promise<void> {
    this.unsubscribe = this.deps.terminalManager.subscribeTerminalsChanged(() => this.collect());
    for (const record of await this.deps.listAgents()) {
      const terminalId = record.labels?.[OPEN_IN_TERMINAL_LABEL];
      if (terminalId && !record.archivedAt) this.terminals.set(record.id, terminalId);
    }
    this.collect();
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  /** The id of the terminal that now has the chat. */
  open(agentId: string): Promise<string> {
    return this.inTurn(agentId, async () => {
      const current = await this.terminalOf(agentId);
      if (current && this.deps.terminalManager.getTerminal(current)) return current;
      if (current) await this.takeBack(agentId);

      const { agentManager, terminalManager } = this.deps;
      const agent = await this.deps.loadAgent(agentId);
      if (!agent.workspaceId) throw new Error("This chat has no project folder to open.");
      const launch = await agentManager.handToTerminal(agentId);
      const terminalId = randomUUID();
      try {
        await terminalManager.createTerminal({
          id: terminalId,
          cwd: agent.cwd,
          workspaceId: agent.workspaceId,
          name: launch.name,
          command: launch.command,
          args: launch.args,
          env: launch.env,
        });
        this.terminals.set(agentId, terminalId);
        await agentManager.setLabels(agentId, { [OPEN_IN_TERMINAL_LABEL]: terminalId });
      } catch (error) {
        await this.takeBack(agentId);
        throw error;
      }
      return terminalId;
    });
  }

  /** Closes the terminal, if it is still there, and loads what was said in it. */
  close(agentId: string): Promise<void> {
    return this.inTurn(agentId, async () => {
      const terminalId = await this.terminalOf(agentId);
      if (!terminalId) return;
      if (this.deps.terminalManager.getTerminal(terminalId)) {
        await this.deps.terminalManager.killTerminalAndWait(terminalId);
      }
      await this.takeBack(agentId);
    });
  }

  /** A chat that was archived in its terminal has only the label left when it comes back. */
  private async terminalOf(agentId: string): Promise<string | null> {
    const known = this.terminals.get(agentId);
    if (known) return known;
    const record = (await this.deps.listAgents()).find((agent) => agent.id === agentId);
    return record?.labels?.[OPEN_IN_TERMINAL_LABEL] ?? null;
  }

  private collect(): void {
    for (const [agentId, terminalId] of this.terminals) {
      if (this.deps.terminalManager.getTerminal(terminalId)) continue;
      void this.close(agentId).catch((error: unknown) => {
        this.terminals.delete(agentId);
        this.deps.logger.warn({ err: error, agentId }, "Could not bring a chat back from Terminal");
      });
    }
  }

  private async takeBack(agentId: string): Promise<void> {
    await this.deps.loadAgent(agentId);
    await this.deps.agentManager.returnFromTerminal(agentId);
    await this.deps.agentManager.setLabels(agentId, { [OPEN_IN_TERMINAL_LABEL]: null });
    this.terminals.delete(agentId);
  }

  private inTurn<T>(agentId: string, move: () => Promise<T>): Promise<T> {
    const previous = this.moves.get(agentId) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(move);
    this.moves.set(agentId, next);
    const forget = () => {
      if (this.moves.get(agentId) === next) this.moves.delete(agentId);
    };
    next.then(forget, forget);
    return next;
  }
}
