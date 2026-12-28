import { spawnProcess } from "../../utils/spawn.js";
import { terminateWithTreeKill } from "../../utils/tree-kill.js";

export interface AgentShellResult {
  /** Null when the command never ran or was stopped. */
  exitCode: number | null;
  stdout: string;
  stderr: string;
  /** Both, in the order they came. */
  output: string;
}

/** Runs a command where the agent runs: in its folder, inside the network sandbox. */
export async function runInAgentShell({
  command,
  cwd,
  shell = "sh",
  input,
  env,
  signal,
  timeoutMs,
  keepChars,
}: {
  command: string;
  cwd: string;
  shell?: "sh" | "bash";
  input?: string;
  env?: Record<string, string>;
  signal?: AbortSignal;
  timeoutMs: number;
  /** How much of the end of the output to keep. */
  keepChars: number;
}): Promise<AgentShellResult> {
  const result: AgentShellResult = { exitCode: null, stdout: "", stderr: "", output: "" };
  if (signal?.aborted) return result;
  const child = spawnProcess(shell, ["-lc", command], {
    cwd,
    agentNetwork: true,
    stdio: ["pipe", "pipe", "pipe"],
    ...(env ? { envOverlay: env } : {}),
  });
  const keep = (stream: "stdout" | "stderr") => (chunk: string) => {
    result[stream] = (result[stream] + chunk).slice(-keepChars);
    result.output = (result.output + chunk).slice(-keepChars);
  };
  child.stdout?.setEncoding("utf8").on("data", keep("stdout"));
  child.stderr?.setEncoding("utf8").on("data", keep("stderr"));
  // A command that never reads its input closes the pipe first.
  child.stdin?.on("error", () => undefined);
  child.stdin?.end(input ?? "");

  const stop = () =>
    void terminateWithTreeKill(child, { gracefulTimeoutMs: 1_000, forceTimeoutMs: 1_000 });
  const timer = setTimeout(stop, timeoutMs);
  signal?.addEventListener("abort", stop, { once: true });
  // A failed spawn reports an error and may or may not close too; the first one decides.
  const closed = new Promise<void>((resolve) => {
    child.on("close", (code) => {
      result.exitCode = code;
      resolve();
    });
  });
  const failed = new Promise<void>((resolve) => {
    child.on("error", (error) => {
      keep("stderr")(`${result.output ? "\n" : ""}${error.message}`);
      resolve();
    });
  });
  try {
    await Promise.race([closed, failed]);
    return result;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
}
