import type { ChildProcess, SpawnOptions } from "node:child_process";
import { spawnProcess as spawnCli, execCommand as execCli } from "@ganger/plugin/server";
import { createExternalCommandProcessEnv, type ProcessEnvRecord } from "../server/ganger-env.js";

interface ExternalEnvOptions {
  baseEnv?: ProcessEnvRecord;
  envMode?: "external" | "internal";
  env?: ProcessEnvRecord;
  envOverlay?: ProcessEnvRecord;
}

export type SpawnProcessOptions = Omit<SpawnOptions, "env"> &
  ExternalEnvOptions & {
    /** An agent process: its traffic goes through Ganger's network list (see egress/). */
    agentNetwork?: boolean;
  };

export type AgentLaunchWrapper = (launch: {
  command: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  /** Where the agent starts; its checkout is the folder it may write. */
  cwd?: string;
}) => { command: string; args: string[]; env: NodeJS.ProcessEnv };

let agentLaunchWrapper: AgentLaunchWrapper | null = null;

/** Installed by the daemon once its network proxy runs; null removes it. */
export function setAgentLaunchWrapper(wrapper: AgentLaunchWrapper | null): void {
  agentLaunchWrapper = wrapper;
}

interface ExecCommandOptions extends ExternalEnvOptions {
  cwd?: string;
  encoding?: BufferEncoding;
  killSignal?: NodeJS.Signals;
  timeout?: number;
  maxBuffer?: number;
  shell?: boolean | string;
  signal?: AbortSignal;
}

interface ExecCommandResult {
  stdout: string;
  stderr: string;
}

export function spawnProcess(
  command: string,
  args: string[],
  options?: SpawnProcessOptions,
): ChildProcess {
  const { baseEnv, env, envOverlay, agentNetwork, ...spawnOptions } = options ?? {};
  const resolvedBaseEnv = env ?? baseEnv ?? process.env;
  const childEnv =
    options?.envMode === "internal"
      ? ({ ...resolvedBaseEnv, ...envOverlay } as NodeJS.ProcessEnv)
      : createExternalCommandProcessEnv(
          command,
          resolvedBaseEnv,
          ...(envOverlay ? [envOverlay] : []),
        );
  const launch =
    agentNetwork && agentLaunchWrapper
      ? agentLaunchWrapper({
          command,
          args,
          env: childEnv,
          cwd: typeof spawnOptions.cwd === "string" ? spawnOptions.cwd : undefined,
        })
      : { command, args, env: childEnv };

  return spawnCli(launch.command, launch.args, {
    ...spawnOptions,
    env: launch.env,
    signal: options?.signal,
  });
}

export async function execCommand(
  command: string,
  args: string[],
  options?: ExecCommandOptions,
): Promise<ExecCommandResult> {
  const { baseEnv, env, envOverlay } = options ?? {};
  const resolvedBaseEnv = env ?? baseEnv ?? process.env;
  const childEnv =
    options?.envMode === "internal"
      ? ({ ...resolvedBaseEnv, ...envOverlay } as NodeJS.ProcessEnv)
      : createExternalCommandProcessEnv(
          command,
          resolvedBaseEnv,
          ...(envOverlay ? [envOverlay] : []),
        );

  return execCli(command, args, {
    cwd: options?.cwd,
    env: childEnv,
    shell: options?.shell,
    encoding: options?.encoding ?? "utf8",
    signal: options?.signal,
    killSignal: options?.killSignal,
    timeout: options?.timeout,
    maxBuffer: options?.maxBuffer,
  }) as Promise<ExecCommandResult>;
}
