import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

const StatusLineSchema = z.object({
  type: z.literal("command"),
  command: z.string().min(1),
  refreshInterval: z.number().positive().optional(),
});

/** The settings Claude Code only acts on in its terminal, so Ganger has to. */
export interface ClaudeTerminalSettings {
  statusLine: { command: string; refreshInterval?: number } | null;
  /** Whether Claude answers after a command typed with `!`. */
  respondToBashCommands: boolean;
}

/** The last file wins, as in Claude Code: yours, the project's, this checkout's, the company's. */
function settingsFiles(configDir: string, cwd: string): string[] {
  return [
    path.join(configDir, "settings.json"),
    path.join(cwd, ".claude", "settings.json"),
    path.join(cwd, ".claude", "settings.local.json"),
    "/etc/claude-code/managed-settings.json",
  ];
}

async function readSettingsFile(file: string): Promise<Record<string, unknown>> {
  try {
    const parsed = z
      .record(z.string(), z.unknown())
      .safeParse(JSON.parse(await readFile(file, "utf8")));
    return parsed.success ? parsed.data : {};
  } catch {
    // Missing, or not JSON. Claude Code reports the second itself.
    return {};
  }
}

export async function readClaudeTerminalSettings(input: {
  configDir: string;
  cwd: string;
}): Promise<ClaudeTerminalSettings> {
  const files = await Promise.all(settingsFiles(input.configDir, input.cwd).map(readSettingsFile));
  const settings: Record<string, unknown> = Object.assign({}, ...files);
  const statusLine = StatusLineSchema.safeParse(settings.statusLine);
  return {
    statusLine: statusLine.success && settings.disableAllHooks !== true ? statusLine.data : null,
    respondToBashCommands: settings.respondToBashCommands !== false,
  };
}
