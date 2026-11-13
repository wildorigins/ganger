import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { ipcMain } from "electron";
import log from "electron-log/main";

export type AgentInstallResult = "finished" | "unsupported" | "failed";

interface AgentRecipe {
  name: string;
  install: string;
  /** The agent's own sign-in command; model servers have none. */
  signIn?: string;
  /** Files the agent writes once signed in, relative to the home folder. */
  credentials?: string[];
  /** What to run once a model server is installed. */
  afterInstall?: string;
}

// Only the vendors' own installers, and only for agents that install without Node or a
// package manager. The renderer names an agent; it never sends a command.
const RECIPES: Record<string, AgentRecipe> = {
  claude: {
    name: "Claude Code",
    install: "curl -fsSL https://claude.ai/install.sh | bash",
    signIn: "claude",
    credentials: [".claude/.credentials.json"],
  },
  codex: {
    name: "Codex",
    install: [
      'mkdir -p "$HOME/.local/bin"',
      'curl -fsSL "https://github.com/openai/codex/releases/latest/download/codex-$(uname -m)-unknown-linux-musl.tar.gz" | tar -xzO > "$HOME/.local/bin/codex"',
      'chmod +x "$HOME/.local/bin/codex"',
    ].join(" && "),
    signIn: "codex login",
    credentials: [".codex/auth.json"],
  },
  grok: {
    name: "Grok",
    install: "curl -fsSL https://x.ai/cli/install.sh | bash",
    signIn: "grok login",
    credentials: [".grok/auth.json"],
  },
  opencode: {
    name: "OpenCode",
    install: "curl -fsSL https://opencode.ai/install | bash",
    signIn: "opencode auth login",
    credentials: [".local/share/opencode/auth.json"],
  },
  // Model servers for "Models on this PC". Ollama's installer sets up a system service, so
  // it asks for the password in the terminal.
  ollama: {
    name: "Ollama",
    install: "curl -fsSL https://ollama.com/install.sh | sh",
    afterInstall:
      "printf 'Next, download a model in this window, for example:  ollama pull qwen3\\n\\n'",
  },
  lmstudio: {
    name: "LM Studio",
    install: "curl -fsSL https://lmstudio.ai/install.sh | bash",
    afterInstall: [
      "lms server start",
      "printf '\\nNext, download a model in this window, for example:  lms get qwen3\\n\\n'",
    ].join("; "),
  },
};

/** Where the installers above put their commands. */
export const AGENT_BIN_DIRS = [".local/bin", ".grok/bin", ".opencode/bin", ".lmstudio/bin"];

export function installableAgents(): string[] {
  return process.platform === "linux" ? Object.keys(RECIPES) : [];
}

function agentPath(): string {
  return AGENT_BIN_DIRS.map((dir) => `$HOME/${dir}`).join(":");
}

export function setupScript(recipe: AgentRecipe): string {
  return [
    "set -o pipefail",
    `printf '\\nInstalling ${recipe.name}...\\n\\n'`,
    `if ! { ${recipe.install}; }; then`,
    `  printf '\\nThe install did not finish. Check the internet connection, then press Install in Ganger again.\\n'`,
    "  read -r -p 'Press Enter to close. ' _",
    "  exit 1",
    "fi",
    `printf '\\n${recipe.name} is installed.\\n'`,
    recipe.signIn ? signInLines(recipe) : afterInstallLines(recipe),
  ].join("\n");
}

export function signInScript(recipe: AgentRecipe): string {
  return signInLines(recipe);
}

function afterInstallLines(recipe: AgentRecipe): string {
  return [`export PATH="${agentPath()}:$PATH"`, recipe.afterInstall ?? "", "exec bash"].join("\n");
}

function signInLines(recipe: AgentRecipe): string {
  return [
    `export PATH="${agentPath()}:$PATH"`,
    `printf '\\nSign in to ${recipe.name} below. A browser page may open for it.\\nOnce you are signed in, close this window and go back to Ganger.\\n\\n'`,
    recipe.signIn ?? "",
    "read -r -p 'Press Enter to close. ' _",
  ].join("\n");
}

/** null when Ganger has no way to tell. */
export function isSignedIn(provider: unknown, home = homedir()): boolean | null {
  const recipe = typeof provider === "string" ? RECIPES[provider] : undefined;
  if (!recipe?.credentials || process.platform !== "linux") return null;
  return recipe.credentials.some((file) => existsSync(join(home, file)));
}

const TERMINALS: { command: string; args: (script: string) => string[] }[] = [
  { command: "x-terminal-emulator", args: (script) => ["-e", "bash", "-c", script] },
  { command: "wildos-terminal", args: (script) => ["-e", "bash", "-c", script] },
  { command: "konsole", args: (script) => ["-e", "bash", "-c", script] },
  { command: "gnome-terminal", args: (script) => ["--wait", "--", "bash", "-c", script] },
  { command: "xterm", args: (script) => ["-e", "bash", "-c", script] },
];

function findTerminal(): (typeof TERMINALS)[number] | null {
  const dirs = (process.env.PATH ?? "").split(":").filter(Boolean);
  return (
    TERMINALS.find((terminal) => dirs.some((dir) => existsSync(`${dir}/${terminal.command}`))) ??
    null
  );
}

function runInTerminal(script: string): Promise<AgentInstallResult> {
  const terminal = process.platform === "linux" ? findTerminal() : null;
  if (!terminal) return Promise.resolve("unsupported");
  return new Promise((resolve) => {
    const child = spawn(terminal.command, terminal.args(script), {
      cwd: process.env.HOME,
      stdio: "ignore",
    });
    child.once("error", (error) => {
      log.warn("[agent-setup] terminal did not open", { terminal: terminal.command, error });
      resolve("failed");
    });
    child.once("exit", () => resolve("finished"));
  });
}

/** Opens a terminal window that installs the agent and then signs it in. */
export function installAgent(provider: unknown): Promise<AgentInstallResult> {
  const recipe = typeof provider === "string" ? RECIPES[provider] : undefined;
  return recipe ? runInTerminal(setupScript(recipe)) : Promise.resolve("unsupported");
}

/** Opens a terminal window running the agent's own sign-in. */
export function signInAgent(provider: unknown): Promise<AgentInstallResult> {
  const recipe = typeof provider === "string" ? RECIPES[provider] : undefined;
  return recipe?.signIn ? runInTerminal(signInScript(recipe)) : Promise.resolve("unsupported");
}

export function registerAgentSetupHandlers(): void {
  ipcMain.handle("ganger:agent-setup:installable", () => installableAgents());
  ipcMain.handle("ganger:agent-setup:install", (_event, provider: unknown) =>
    installAgent(provider),
  );
  ipcMain.handle("ganger:agent-setup:sign-in", (_event, provider: unknown) =>
    signInAgent(provider),
  );
  ipcMain.handle("ganger:agent-setup:signed-in", (_event, provider: unknown) =>
    isSignedIn(provider),
  );
}
