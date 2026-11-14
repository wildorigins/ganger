import type { Logger } from "pino";
import type { GangerJobCheck } from "@ganger/protocol/ganger-config-schema";
import { spawnProcess } from "../../utils/spawn.js";

/** The label the Board reads to place a job while its checks run, pass or fail. */
export const CHECKS_LABEL = "ganger-checks";
export const CHECKS_FAILED_LABEL = "ganger-checks-failed";

export type ChecksState = "running" | "passed" | "fixing" | "failed";

/** How many times the agent is sent back to fix failing checks before the job needs you. */
export const MAX_FIX_ROUNDS = 3;
const CHECK_TIMEOUT_MS = 15 * 60_000;
const OUTPUT_TAIL_CHARS = 4_000;

export interface CheckRunResult {
  exitCode: number | null;
  output: string;
}

export type RunCheckCommand = (input: {
  command: string;
  cwd: string;
  signal: AbortSignal;
}) => Promise<CheckRunResult>;

export interface JobChecksDeps {
  logger: Logger;
  /** The project's checks, read from the ganger.json Project setup saves. */
  readChecks: (cwd: string) => Promise<GangerJobCheck[]>;
  runCommand: RunCheckCommand;
  setLabels: (agentId: string, labels: Record<string, string>) => Promise<void>;
  sendToAgent: (agentId: string, prompt: string) => Promise<void>;
}

export function enabledChecks(checks: readonly GangerJobCheck[]): GangerJobCheck[] {
  return checks.filter((check) => check.enabled !== false && check.command.trim().length > 0);
}

export function buildFixPrompt(input: { check: GangerJobCheck; result: CheckRunResult }): string {
  const tail = input.result.output.slice(-OUTPUT_TAIL_CHARS).trimEnd();
  const exit =
    input.result.exitCode === null ? "did not finish" : `exited with ${input.result.exitCode}`;
  return [
    `Ganger runs the project's checks before this job goes to Review. "${input.check.name}" (\`${input.check.command}\`) ${exit}:`,
    "",
    "```",
    tail || "(no output)",
    "```",
    "",
    "Fix what makes it fail without changing what the check tests, then finish.",
  ].join("\n");
}

/** Runs a check through a login shell, in the agent's network sandbox, keeping its output. */
export const runCheckInShell: RunCheckCommand = async ({ command, cwd, signal }) => {
  let output = "";
  const child = spawnProcess("sh", ["-lc", command], {
    cwd,
    signal,
    agentNetwork: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const keep = (chunk: Buffer) => {
    output = (output + chunk.toString("utf8")).slice(-OUTPUT_TAIL_CHARS * 4);
  };
  child.stdout?.on("data", keep);
  child.stderr?.on("data", keep);
  const timer = setTimeout(() => child.kill("SIGTERM"), CHECK_TIMEOUT_MS);
  // A failed spawn reports an error and may or may not close too; the first one decides.
  const closed = new Promise<CheckRunResult>((resolve) => {
    child.on("close", (code) => resolve({ exitCode: code, output }));
  });
  const failed = new Promise<CheckRunResult>((resolve) => {
    child.on("error", (error) =>
      resolve({ exitCode: null, output: `${output}\n${error.message}` }),
    );
  });
  try {
    return await Promise.race([closed, failed]);
  } finally {
    clearTimeout(timer);
  }
};

/**
 * When a job's agent finishes, runs the project's checks in its folder. A pass lets the job reach
 * Review; a failure goes back to the agent with the output, a few times, before the job needs you.
 */
export class JobChecks {
  private readonly deps: JobChecksDeps;
  private readonly running = new Map<string, AbortController>();
  private readonly rounds = new Map<string, number>();

  constructor(deps: JobChecksDeps) {
    this.deps = deps;
  }

  /** A new turn makes the old results stale, so a run in progress stops. */
  cancel(agentId: string): void {
    this.running.get(agentId)?.abort();
    this.running.delete(agentId);
  }

  forget(agentId: string): void {
    this.cancel(agentId);
    this.rounds.delete(agentId);
  }

  async runAfterTurn(agent: { id: string; cwd: string }): Promise<ChecksState | null> {
    const checks = enabledChecks(await this.deps.readChecks(agent.cwd).catch(() => []));
    if (checks.length === 0) return null;
    this.cancel(agent.id);
    const controller = new AbortController();
    this.running.set(agent.id, controller);
    await this.deps.setLabels(agent.id, { [CHECKS_LABEL]: "running", [CHECKS_FAILED_LABEL]: "" });
    try {
      for (const check of checks) {
        const result = await this.deps.runCommand({
          command: check.command,
          cwd: agent.cwd,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return null;
        if (result.exitCode === 0) continue;
        return await this.handleFailure(agent.id, check, result);
      }
      this.rounds.delete(agent.id);
      await this.deps.setLabels(agent.id, { [CHECKS_LABEL]: "passed" });
      return "passed";
    } catch (error) {
      this.deps.logger.warn({ err: error, agentId: agent.id }, "Job checks could not run");
      return null;
    } finally {
      if (this.running.get(agent.id) === controller) this.running.delete(agent.id);
    }
  }

  private async handleFailure(
    agentId: string,
    check: GangerJobCheck,
    result: CheckRunResult,
  ): Promise<ChecksState> {
    const round = (this.rounds.get(agentId) ?? 0) + 1;
    this.rounds.set(agentId, round);
    if (round > MAX_FIX_ROUNDS) {
      this.rounds.delete(agentId);
      await this.deps.setLabels(agentId, {
        [CHECKS_LABEL]: "failed",
        [CHECKS_FAILED_LABEL]: check.name,
      });
      return "failed";
    }
    await this.deps.setLabels(agentId, {
      [CHECKS_LABEL]: "fixing",
      [CHECKS_FAILED_LABEL]: check.name,
    });
    await this.deps.sendToAgent(agentId, buildFixPrompt({ check, result }));
    return "fixing";
  }
}
