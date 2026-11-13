import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { ipcMain } from "electron";
import log from "electron-log/main";

export type AgentInstallResult = "finished" | "unsupported" | "failed";

interface AgentRecipe {
  name: string;
  install: string;
  signIn: string;
}

// Only the vendors' own installers, and only for agents that install without Node or a
// package manager (Gemini CLI needs Node, so it has none). The renderer names an agent;
// it never sends a command.
const RECIPES: Record<string, AgentRecipe> = {
  claude: {
    name: "Claude Code",
    install: "curl -fsSL https://claude.ai/install.sh | bash",
    signIn: "claude",
  },
  codex: {
    name: "Codex",
    install: [
      'mkdir -p "$HOME/.local/bin"',
      'curl -fsSL "https://github.com/openai/codex/releases/latest/download/codex-$(uname -m)-unknown-linux-musl.tar.gz" | tar -xzO > "$HOME/.local/bin/codex"',
      'chmod +x "$HOME/.local/bin/codex"',
    ].join(" && "),
    signIn: "codex login",
  },
  grok: {
    name: "Grok",
    install: "curl -fsSL https://x.ai/cli/install.sh | bash",
    signIn: "grok login",
  },
  opencode: {
    name: "OpenCode",
    install: "curl -fsSL https://opencode.ai/install | bash",
    signIn: "opencode auth login",
  },
};

/** Where the installers above put their commands. */
export const AGENT_BIN_DIRS = [".local/bin", ".grok/bin", ".opencode/bin"];

export function installableAgents(): string[] {
  return process.platform === "linux" ? Object.keys(RECIPES) : [];
}

export function setupScript(recipe: AgentRecipe): string {
  const path = AGENT_BIN_DIRS.map((dir) => `$HOME/${dir}`).join(":");
  return [
    "set -o pipefail",
    `printf '\\nInstalling ${recipe.name}...\\n\\n'`,
    `if ! { ${recipe.install}; }; then`,
    `  printf '\\nThe install did not finish. Check the internet connection, then press Install in Ganger again.\\n'`,
    "  read -r -p 'Press Enter to close. ' _",
    "  exit 1",
    "fi",
    `export PATH="${path}:$PATH"`,
    `printf '\\n${recipe.name} is installed. Now sign in below.\\nOnce you are signed in, close this window and go back to Ganger.\\n\\n'`,
    recipe.signIn,
    "read -r -p 'Press Enter to close. ' _",
  ].join("\n");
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

/** Opens a terminal window that installs the agent and then signs it in. */
export function installAgent(provider: unknown): Promise<AgentInstallResult> {
  const recipe = typeof provider === "string" ? RECIPES[provider] : undefined;
  const terminal = process.platform === "linux" ? findTerminal() : null;
  if (!recipe || !terminal) return Promise.resolve("unsupported");
  return new Promise((resolve) => {
    const child = spawn(terminal.command, terminal.args(setupScript(recipe)), {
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

export function registerAgentSetupHandlers(): void {
  ipcMain.handle("ganger:agent-setup:installable", () => installableAgents());
  ipcMain.handle("ganger:agent-setup:install", (_event, provider: unknown) =>
    installAgent(provider),
  );
}
