import pino from "pino";
import { beforeEach, describe, expect, test } from "vitest";
import { OPEN_IN_TERMINAL_LABEL } from "@ganger/protocol/agent-labels";
import { TerminalHandover, type TerminalHandoverDeps } from "./terminal-handover.js";

/** Who may write to the chat, and the terminals that are running. */
class World {
  writer: "ganger" | "terminal" = "ganger";
  labels: Record<string, string> = {};
  terminals = new Set<string>();
  working = false;
  terminalFails = false;
  private listeners = new Set<() => void>();

  readonly handover = new TerminalHandover(this.deps());

  exit(terminalId: string) {
    this.terminals.delete(terminalId);
    for (const listener of this.listeners) listener();
  }

  private deps(): TerminalHandoverDeps {
    const getTerminal = (id: string) => (this.terminals.has(id) ? { id } : undefined);
    return {
      logger: pino({ level: "silent" }),
      loadAgent: async () => ({ cwd: "/repo", workspaceId: "w1" }),
      listAgents: async () => [{ id: "a1", labels: this.labels }],
      agentManager: {
        handToTerminal: async () => {
          if (this.working) throw new Error("still working");
          this.writer = "terminal";
          return { name: "Claude Code", command: "claude", args: ["--resume", "s1"], env: {} };
        },
        returnFromTerminal: async () => {
          this.writer = "ganger";
        },
        setLabels: async (_agentId, patch) => {
          for (const [name, value] of Object.entries(patch)) {
            if (value === null) delete this.labels[name];
            else this.labels[name] = value;
          }
        },
      },
      terminalManager: {
        createTerminal: async ({ id = "" }) => {
          if (this.terminalFails) throw new Error("no terminal");
          this.terminals.add(id);
          return { id };
        },
        getTerminal,
        killTerminalAndWait: async (id: string) => this.exit(id),
        subscribeTerminalsChanged: (listener: () => void) => {
          this.listeners.add(listener);
          return () => this.listeners.delete(listener);
        },
      } as unknown as TerminalHandoverDeps["terminalManager"],
    };
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

describe("TerminalHandover", () => {
  let world: World;
  beforeEach(async () => {
    world = new World();
    await world.handover.start();
  });

  test("gives the chat to one terminal, and takes it back when that closes", async () => {
    const terminalId = await world.handover.open("a1");
    expect(world.writer).toBe("terminal");
    expect(world.labels[OPEN_IN_TERMINAL_LABEL]).toBe(terminalId);
    expect(await world.handover.open("a1")).toBe(terminalId);

    world.exit(terminalId);
    await settle();
    expect(world.writer).toBe("ganger");
    expect(world.labels).toEqual({});
  });

  test("closes the terminal when the chat is asked back", async () => {
    await world.handover.open("a1");
    await world.handover.close("a1");
    expect(world.terminals.size).toBe(0);
    expect(world.writer).toBe("ganger");
  });

  test("leaves a working agent where it is", async () => {
    world.working = true;
    await expect(world.handover.open("a1")).rejects.toThrow("still working");
    expect(world.terminals.size).toBe(0);
    expect(world.labels).toEqual({});
  });

  test("keeps the chat when no terminal opens", async () => {
    world.terminalFails = true;
    await expect(world.handover.open("a1")).rejects.toThrow("no terminal");
    expect(world.writer).toBe("ganger");
  });

  test("after a restart, brings back a chat whose terminal has gone", async () => {
    world.writer = "terminal";
    world.labels[OPEN_IN_TERMINAL_LABEL] = "old";
    await world.handover.start();
    await settle();
    expect(world.writer).toBe("ganger");
    expect(world.labels).toEqual({});
  });

  test("brings back a chat it only knows by its label", async () => {
    world.writer = "terminal";
    world.labels[OPEN_IN_TERMINAL_LABEL] = "old";
    await world.handover.close("a1");
    expect(world.writer).toBe("ganger");
    expect(world.labels).toEqual({});
  });
});
