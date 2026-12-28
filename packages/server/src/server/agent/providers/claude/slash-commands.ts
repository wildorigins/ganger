import type { SlashCommand } from "@anthropic-ai/claude-agent-sdk";
import type { AgentSlashCommand } from "../../agent-sdk-types.js";

/**
 * What Claude Code reports for a command. The SDK's type leaves out where a command comes from,
 * so every field beyond it may be missing.
 */
export type ReportedSlashCommand = SlashCommand & {
  builtin?: boolean;
  /** `user`, `project`, `synced` (from claude.ai) or `workflow`. Plugins have none. */
  source?: string;
  /** What the description ends with to say the same, such as ` (user)`. */
  descriptionEnding?: string;
  /** The line Claude Code's own menu shows when the description is written for the model. */
  menuDescription?: string;
};

// These draw on Claude Code's own terminal, start sessions only its servers start, or are gone.
const TERMINAL_ONLY_COMMANDS = new Set([
  "color",
  "config",
  "extra-usage",
  "focus",
  "heapdump",
  "workflow-launch-exec",
]);

/** Commands whose terminal screen Ganger draws itself. */
const COMMAND_ACTIONS: ReadonlyMap<string, string> = new Map([
  ["clear", "clear"],
  ["model", "model"],
  ["mcp", "mcp"],
  ["agents", "subagents"],
  ["context", "context"],
  ["output-style", "output-style"],
  ["rewind", "rewind"],
]);

// The ones reached for most, so an empty search opens on them. The rest follow by name.
const FIRST_BUILT_INS = [
  "compact",
  "clear",
  "model",
  "mcp",
  "agents",
  "context",
  "output-style",
  "code-review",
  "rewind",
];

const SESSION_COMMANDS = new Set([
  "clear",
  "compact",
  "context",
  "debug",
  "init",
  "loop",
  "schedule",
  "usage",
]);

const GROUP_ORDER = ["builtin", "skill", "plugin"];

// Claude Code reserves `__`-prefixed commands for its own server-launched sessions
// (for example `/__remote-workflow`); a user cannot run them from a Ganger agent.
function isListed(command: ReportedSlashCommand): boolean {
  return !command.name.startsWith("__") && !TERMINAL_ONLY_COMMANDS.has(command.name);
}

function describeOrigin(
  command: ReportedSlashCommand,
): Pick<AgentSlashCommand, "group" | "origin"> {
  // Older Claude Code versions mark nothing as built in.
  if (command.builtin || SESSION_COMMANDS.has(command.name)) return { group: "builtin" };
  if (command.source === "user") return { group: "skill", origin: "user" };
  if (command.source === "project" || command.source === "local") {
    return { group: "skill", origin: "project" };
  }
  if (command.source === "synced") return { group: "skill", origin: "claude.ai" };
  const plugin = command.name.includes(":") ? command.name.split(":")[0] : undefined;
  return plugin ? { group: "plugin", origin: plugin } : { group: "skill" };
}

function describe(command: ReportedSlashCommand, plugin: string | undefined): string {
  let text = command.menuDescription ?? command.description;
  const ending = command.descriptionEnding;
  if (ending && text.endsWith(ending)) text = text.slice(0, -ending.length);
  const prefix = `(${plugin}) `;
  return plugin && text.startsWith(prefix) ? text.slice(prefix.length) : text;
}

function toAgentCommand(command: ReportedSlashCommand): AgentSlashCommand {
  const { group, origin } = describeOrigin(command);
  const action = COMMAND_ACTIONS.get(command.name);
  return {
    name: command.name,
    description: describe(command, group === "plugin" ? origin : undefined),
    argumentHint: command.argumentHint,
    // Inline autocomplete offers skills only; the worst a wrong guess does is an inert suggestion.
    kind: SESSION_COMMANDS.has(command.name) || action ? "command" : "skill",
    group,
    ...(origin ? { origin } : {}),
    ...(command.aliases?.length ? { aliases: command.aliases } : {}),
    ...(action ? { action } : {}),
  };
}

function rank(command: AgentSlashCommand): number {
  const first = FIRST_BUILT_INS.indexOf(command.name);
  return first === -1 ? FIRST_BUILT_INS.length : first;
}

/** The commands a chat offers, grouped, with the terminal's own left out. */
export function toAgentSlashCommands(
  reported: readonly ReportedSlashCommand[],
  own: readonly AgentSlashCommand[],
): AgentSlashCommand[] {
  const commands = new Map<string, AgentSlashCommand>();
  for (const command of reported) {
    if (isListed(command) && !commands.has(command.name)) {
      commands.set(command.name, toAgentCommand(command));
    }
  }
  for (const command of own) {
    if (!commands.has(command.name)) commands.set(command.name, command);
  }
  return [...commands.values()].sort(
    (a, b) =>
      GROUP_ORDER.indexOf(a.group ?? "skill") - GROUP_ORDER.indexOf(b.group ?? "skill") ||
      rank(a) - rank(b) ||
      a.name.localeCompare(b.name),
  );
}
