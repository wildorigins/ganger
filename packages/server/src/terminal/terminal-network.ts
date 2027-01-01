import { TERMINAL_TAG } from "../server/egress/proxy.js";
import { buildAgentLaunch, readAgentNetworkRuntime } from "../server/egress/sandbox.js";
import { openServicePort } from "../server/egress/service-port.js";

let gangerHome: string | null = null;

/** Where to find the running daemon's agent network settings. */
export function setTerminalNetworkHome(home: string): void {
  gangerHome = home;
}

/**
 * Starts a job terminal the way agents start: in the sandbox when this system
 * has one, and always with Ganger's proxy as the way out. A service's terminal
 * also gets a way in: this PC reaches its port until `close` is called.
 */
export async function wrapTerminalLaunch(launch: {
  command: string;
  /** A Windows command line arrives as one string; it is left as it is. */
  args: string[] | string;
  env: Record<string, string>;
  /** The terminal's folder: in the sandbox, the one folder it may write. */
  cwd?: string;
  servicePort?: number;
}): Promise<{
  command: string;
  args: string[] | string;
  env: Record<string, string>;
  close?: () => void;
}> {
  if (!gangerHome || typeof launch.args === "string") return launch;
  const runtime = await readAgentNetworkRuntime(gangerHome);
  if (!runtime) return launch;
  const sandboxed = Boolean(runtime.bwrapPath && runtime.proxySocket);
  const service =
    sandboxed && launch.servicePort
      ? await openServicePort({ gangerHome, port: launch.servicePort })
      : undefined;
  const wrapped = buildAgentLaunch(
    runtime,
    { command: launch.command, args: launch.args, env: launch.env, cwd: launch.cwd },
    { tag: TERMINAL_TAG, service },
  );
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(wrapped.env)) {
    if (value !== undefined) env[key] = value;
  }
  return {
    command: wrapped.command,
    args: wrapped.args,
    env,
    ...(service ? { close: () => service.close() } : {}),
  };
}
