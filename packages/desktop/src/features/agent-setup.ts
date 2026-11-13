import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { ipcMain } from "electron";
import log from "electron-log/main";

export type AgentInstallResult = "finished" | "unsupported" | "failed";

interface AgentRecipe {
  name: string;
  install: string;
  binary: string;
}

// Only the vendors' own installers, and only for agents that install without Node or a
// package manager. The renderer names an agent; it never sends a command.
const RECIPES: Record<string, AgentRecipe> = {
  claude: {
    name: "Claude Code",
    install: "curl -fsSL https://claude.ai/install.sh | bash",
    binary: "claude",
  },
};

export function installableAgents(): string[] {
  return process.platform === "linux" ? Object.keys(RECIPES) : [];
}

export function setupScript(recipe: AgentRecipe): string {
  return [
    "set -o pipefail",
    `printf '\\nInstalling ${recipe.name}...\\n\\n'`,
    `if ! ${recipe.install}; then`,
    `  printf '\\nThe install did not finish. Check the internet connection, then press Install in Ganger again.\\n'`,
    "  read -r -p 'Press Enter to close. ' _",
    "  exit 1",
    "fi",
    'export PATH="$HOME/.local/bin:$PATH"',
    `printf '\\n${recipe.name} is installed. Now sign in below.\\nOnce you are signed in, close this window and go back to Ganger.\\n\\n'`,
    `exec ${recipe.binary}`,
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

/** Opens a terminal window that installs the agent and starts it so the user can sign in. */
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
