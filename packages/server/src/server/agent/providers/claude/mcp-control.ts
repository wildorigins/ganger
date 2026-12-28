import type { ChildProcess } from "node:child_process";
import path from "node:path";
import type { McpServerStatus, Query, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import type { ProviderRuntimeSettings } from "../../provider-launch-config.js";
import { spawnProcess } from "../../../../utils/spawn.js";
import { terminateWithTreeKill } from "../../../../utils/tree-kill.js";
import { claudeConfigDir } from "./project-dir.js";
import { claudeQuery, type ClaudeQueryContext, type ClaudeQueryInput } from "./query.js";

export type ClaudeMcpServerStatus = McpServerStatus;

/**
 * A Claude Code process that never gets a prompt, kept to read and change its MCP servers. It
 * starts the way a job does, in the sandbox and behind the network list, so what it reports is
 * what a job in the same folder gets.
 */
export interface ClaudeMcpControl {
  status(): Promise<ClaudeMcpServerStatus[]>;
  /** What replaces the claude.ai sign-in, `signed_out`, or null when that sign-in is in use. */
  connectorsOff(): Promise<string | null>;
  /** Saved by Claude Code in the project's own settings, like the switch in /mcp. */
  setEnabled(name: string, enabled: boolean): Promise<void>;
  reconnect(name: string): Promise<void>;
  /** The page to sign in at, which then opens `redirectUri`; null when already signed in. */
  startSignIn(name: string, redirectUri: string): Promise<string | null>;
  finishSignIn(name: string, callbackUrl: string): Promise<void>;
  onExit(listener: () => void): void;
  close(): Promise<void>;
}

/** Requests Claude Code 2.1 answers but the SDK's types leave out. */
interface SignInQuery {
  mcpAuthenticate?: (
    name: string,
    redirectUri: string,
  ) => Promise<{ authUrl?: string; requiresUserAction?: boolean }>;
  mcpSubmitOAuthCallbackUrl?: (name: string, callbackUrl: string) => Promise<unknown>;
}

type ControlQuery = Pick<
  Query,
  "mcpServerStatus" | "accountInfo" | "toggleMcpServer" | "reconnectMcpServer" | "close"
> &
  SignInQuery;

export interface OpenClaudeMcpControlInput {
  binary: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
  runtimeSettings?: ProviderRuntimeSettings;
  openQuery?: (input: ClaudeQueryInput, context: ClaudeQueryContext) => ControlQuery;
}

const SIGN_IN_UNSUPPORTED =
  "This version of Claude Code can't sign in from Ganger. Use /mcp in a terminal.";

export function openClaudeMcpControl(input: OpenClaudeMcpControlInput): ClaudeMcpControl {
  let endInput!: () => void;
  const ended = new Promise<void>((resolve) => {
    endInput = resolve;
  });
  const prompt: AsyncIterable<SDKUserMessage> = {
    [Symbol.asyncIterator]: () => ({
      next: async () => {
        await ended;
        return { done: true, value: undefined };
      },
    }),
  };
  let child: ChildProcess | undefined;
  const exitListeners = new Set<() => void>();
  const openQuery = input.openQuery ?? ((queryInput, context) => claudeQuery(queryInput, context));
  const query: ControlQuery = openQuery(
    {
      prompt,
      options: {
        pathToClaudeCodeExecutable: input.binary,
        cwd: input.cwd,
        env: input.env,
        persistSession: false,
        settingSources: ["user", "project", "local"],
        settings: { disableAllHooks: true },
      },
    },
    {
      runtimeSettings: input.runtimeSettings,
      onChildProcess: (process) => {
        child = process;
        process.once("exit", () => {
          for (const listener of exitListeners) listener();
        });
      },
    },
  );
  return {
    status: () => query.mcpServerStatus(),
    async connectorsOff() {
      const account = await query.accountInfo();
      const key = account.apiKeySource;
      if (key && key !== "none") return key;
      const token = account.tokenSource;
      if (!token || token === "claude.ai") return null;
      return token === "none" ? "signed_out" : token;
    },
    setEnabled: (name, enabled) => query.toggleMcpServer(name, enabled),
    reconnect: (name) => query.reconnectMcpServer(name),
    async startSignIn(name, redirectUri) {
      if (!query.mcpAuthenticate) throw new Error(SIGN_IN_UNSUPPORTED);
      const result = await query.mcpAuthenticate(name, redirectUri);
      return result.requiresUserAction && result.authUrl ? result.authUrl : null;
    },
    async finishSignIn(name, callbackUrl) {
      if (!query.mcpSubmitOAuthCallbackUrl) throw new Error(SIGN_IN_UNSUPPORTED);
      await query.mcpSubmitOAuthCallbackUrl(name, callbackUrl);
    },
    onExit: (listener) => void exitListeners.add(listener),
    async close() {
      endInput();
      try {
        query.close();
      } finally {
        if (child) {
          await terminateWithTreeKill(child, { gracefulTimeoutMs: 500, forceTimeoutMs: 500 });
        }
      }
    },
  };
}

interface CommandOutput {
  code: number | null;
  stdout: string;
  stderr: string;
}

function runInAgentNetwork(
  command: string,
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number },
): Promise<CommandOutput> {
  return new Promise((resolve, reject) => {
    const child = spawnProcess(command, args, {
      cwd: options.cwd,
      env: options.env,
      stdio: ["ignore", "pipe", "pipe"],
      agentNetwork: true,
      shell: false,
    });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr?.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    const timer = setTimeout(() => {
      void terminateWithTreeKill(child, { gracefulTimeoutMs: 200, forceTimeoutMs: 200 });
    }, options.timeoutMs);
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

/** The user's plugins. Run in Claude Code's own folder, where no project's settings apply. */
export async function listClaudePlugins(input: {
  binary: string;
  env: NodeJS.ProcessEnv;
}): Promise<unknown> {
  const result = await runInAgentNetwork(input.binary, ["plugin", "list", "--json"], {
    cwd: claudeConfigDir(input.env),
    env: input.env,
    timeoutMs: 15_000,
  });
  if (result.code !== 0) throw new Error(result.stderr.trim() || "claude plugin list failed");
  return JSON.parse(result.stdout);
}

/**
 * Claude Code only says "Connection closed" when a server on this PC stops at once. Starting it
 * again the same way, with nothing to talk to, shows what it printed.
 */
export async function readServerStartError(input: {
  command: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  cwd: string;
}): Promise<string | null> {
  try {
    const { code, stderr } = await runInAgentNetwork(input.command, input.args, {
      cwd: input.cwd,
      env: input.env,
      timeoutMs: 8_000,
    });
    if (code === 0) return null;
    const lines = stderr
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    return lines.find((line) => /error/i.test(line)) ?? lines.at(-1) ?? null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

export function claudeSettingsPaths(env: NodeJS.ProcessEnv): {
  configDir: string;
  pluginSources: string[];
} {
  const configDir = claudeConfigDir(env);
  return {
    configDir,
    pluginSources: [
      path.join(configDir, "settings.json"),
      path.join(configDir, "plugins", "installed_plugins.json"),
      path.join(configDir, "plugins", "synced"),
    ],
  };
}
