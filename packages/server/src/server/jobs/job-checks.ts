import type { Logger } from "pino";
import type { GangerJobCheck } from "@ganger/protocol/ganger-config-schema";
import { spawnProcess } from "../../utils/spawn.js";

/** The label the Board reads to place a job while its checks run, pass or fail. */
export const CHECKS_LABEL = "ganger-checks";
export const CHECKS_FAILED_LABEL = "ganger-checks-failed";
/** Each check's latest result, as JSON, so Review can list them beside the reviewer's verdict. */
export const CHECKS_RESULTS_LABEL = "ganger-checks-results";

export type ChecksState = "running" | "passed" | "fixing" | "failed";

export interface CheckResult {
  name: string;
  state: "running" | "passed" | "failed";
  /** How many tests passed, when the check printed a count. */
  passed?: number;
}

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

/** The passed count a test runner prints last, such as vitest's "Tests  118 passed (118)". */
export function readPassedCount(output: string): number | null {
  const matches = [...output.matchAll(/(\d+)\s+(?:tests?\s+)?passed/gi)];
  const last = matches.at(-1)?.[1];
  return last === undefined ? null : Number(last);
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

  /**
   * Runs the checks after a finished turn. "none" means the project has no checks, so the job may
   * go on to its reviewer at once; null means the run stopped or could not start.
   */
  async runAfterTurn(agent: { id: string; cwd: string }): Promise<ChecksState | "none" | null> {
    const checks = enabledChecks(await this.deps.readChecks(agent.cwd).catch(() => []));
    if (checks.length === 0) return "none";
    this.cancel(agent.id);
    const controller = new AbortController();
    this.running.set(agent.id, controller);
    const results: CheckResult[] = checks.map((check) => ({ name: check.name, state: "running" }));
    await this.deps.setLabels(agent.id, {
      [CHECKS_LABEL]: "running",
      [CHECKS_FAILED_LABEL]: "",
      [CHECKS_RESULTS_LABEL]: JSON.stringify(results),
    });
    try {
      for (const [index, check] of checks.entries()) {
        const result = await this.deps.runCommand({
          command: check.command,
          cwd: agent.cwd,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return null;
        const passed = readPassedCount(result.output);
        results[index] = {
          name: check.name,
          state: result.exitCode === 0 ? "passed" : "failed",
          ...(passed === null ? {} : { passed }),
        };
        if (result.exitCode === 0) continue;
        // The checks after a failure did not run, so they are left out rather than shown as running.
        return await this.handleFailure(agent.id, check, result, {
          [CHECKS_RESULTS_LABEL]: JSON.stringify(results.slice(0, index + 1)),
        });
      }
      this.rounds.delete(agent.id);
      await this.deps.setLabels(agent.id, {
        [CHECKS_LABEL]: "passed",
        [CHECKS_RESULTS_LABEL]: JSON.stringify(results),
      });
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
    results: Record<string, string>,
  ): Promise<ChecksState> {
    const round = (this.rounds.get(agentId) ?? 0) + 1;
    this.rounds.set(agentId, round);
    if (round > MAX_FIX_ROUNDS) {
      this.rounds.delete(agentId);
      await this.deps.setLabels(agentId, {
        [CHECKS_LABEL]: "failed",
        [CHECKS_FAILED_LABEL]: check.name,
        ...results,
      });
      return "failed";
    }
    await this.deps.setLabels(agentId, {
      [CHECKS_LABEL]: "fixing",
      [CHECKS_FAILED_LABEL]: check.name,
      ...results,
    });
    await this.deps.sendToAgent(agentId, buildFixPrompt({ check, result }));
    return "fixing";
  }
}
