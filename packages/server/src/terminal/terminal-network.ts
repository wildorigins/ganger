import { buildAgentLaunch, readAgentNetworkRuntime } from "../server/egress/sandbox.js";

let gangerHome: string | null = null;

/** Where to find the running daemon's agent network settings. */
export function setTerminalNetworkHome(home: string): void {
  gangerHome = home;
}

/**
 * Starts a job terminal the way agents start: in the sandbox when this system
 * has one, and always with Ganger's proxy as the way out.
 */
export async function wrapTerminalLaunch(launch: {
  command: string;
  /** A Windows command line arrives as one string; it is left as it is. */
  args: string[] | string;
  env: Record<string, string>;
}): Promise<{ command: string; args: string[] | string; env: Record<string, string> }> {
  if (!gangerHome || typeof launch.args === "string") return launch;
  const runtime = await readAgentNetworkRuntime(gangerHome);
  if (!runtime) return launch;
  const wrapped = buildAgentLaunch(runtime, { ...launch, args: launch.args }, "terminal");
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(wrapped.env)) {
    if (value !== undefined) env[key] = value;
  }
  return { command: wrapped.command, args: wrapped.args, env };
}
