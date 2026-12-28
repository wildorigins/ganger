import type { Agent } from "@/stores/session-store";
import type { AgentSlashCommand } from "@/agent-commands";
import type { WorkspaceDraftTabSetup } from "@/workspace-tabs/model";

export type ClientSlashCommandKind =
  | "archive-agent"
  | "replace-agent-with-draft"
  | "clear-chat"
  | "choose-model"
  | "open-mcp-servers"
  | "open-subagents"
  | "open-context"
  | "open-output-styles"
  | "open-rewind";
export type ClientSlashCommandExecution = "immediate" | "insert";

export interface ClientSlashCommand {
  name: string;
  aliases: readonly string[];
  description: string;
  descriptionKey: `composer.clientCommands.${
    | "archiveAgent"
    | "freshDraft"
    | "clearChat"
    | "chooseModel"
    | "mcpServers"
    | "subagents"
    | "context"
    | "outputStyles"
    | "rewind"}`;
  argumentHint: string;
  kind: ClientSlashCommandKind;
  execution: ClientSlashCommandExecution;
}

export const CLIENT_SLASH_COMMANDS: readonly ClientSlashCommand[] = [
  {
    name: "exit",
    aliases: ["quit", "q"],
    description: "Archive the current agent",
    descriptionKey: "composer.clientCommands.archiveAgent",
    argumentHint: "",
    kind: "archive-agent",
    execution: "immediate",
  },
  {
    name: "clear",
    aliases: ["new"],
    description: "Archive this agent and start a fresh draft",
    descriptionKey: "composer.clientCommands.freshDraft",
    argumentHint: "",
    kind: "replace-agent-with-draft",
    execution: "immediate",
  },
];

type ActionScreen = Pick<ClientSlashCommand, "kind" | "descriptionKey">;

const ACTION_SCREENS = new Map<string, ActionScreen>([
  ["clear", { kind: "clear-chat", descriptionKey: "composer.clientCommands.clearChat" }],
  ["model", { kind: "choose-model", descriptionKey: "composer.clientCommands.chooseModel" }],
  ["mcp", { kind: "open-mcp-servers", descriptionKey: "composer.clientCommands.mcpServers" }],
  ["subagents", { kind: "open-subagents", descriptionKey: "composer.clientCommands.subagents" }],
  ["context", { kind: "open-context", descriptionKey: "composer.clientCommands.context" }],
  [
    "output-style",
    { kind: "open-output-styles", descriptionKey: "composer.clientCommands.outputStyles" },
  ],
  ["rewind", { kind: "open-rewind", descriptionKey: "composer.clientCommands.rewind" }],
]);

/** The Ganger command that stands in for one the provider reports, if this app has its screen. */
export function resolveActionCommand(command: AgentSlashCommand): ClientSlashCommand | null {
  const screen = command.action ? ACTION_SCREENS.get(command.action) : undefined;
  if (!screen) return null;
  return {
    name: command.name,
    aliases: command.aliases ?? [],
    description: command.description,
    argumentHint: "",
    execution: "immediate",
    ...screen,
  };
}

const COMMAND_BY_NAME = new Map<string, ClientSlashCommand>();
for (const command of CLIENT_SLASH_COMMANDS) {
  COMMAND_BY_NAME.set(command.name, command);
  for (const alias of command.aliases) {
    COMMAND_BY_NAME.set(alias, command);
  }
}

export function resolveClientSlashCommand(input: {
  text: string;
  hasAttachments: boolean;
  /** What the agent's provider reports, so its own `/clear` or `/mcp` opens Ganger's screen. */
  providerCommands?: readonly AgentSlashCommand[];
}): ClientSlashCommand | null {
  if (input.hasAttachments) {
    return null;
  }

  const trimmed = input.text.trim();
  if (!trimmed.startsWith("/")) {
    return null;
  }

  const commandName = trimmed.slice(1);
  if (!commandName || /\s/.test(commandName)) {
    return null;
  }

  const reported = input.providerCommands?.find(
    (command) => command.name === commandName || command.aliases?.includes(commandName),
  );
  const action = reported ? resolveActionCommand(reported) : null;
  return action ?? COMMAND_BY_NAME.get(commandName) ?? null;
}

export function buildDraftAgentSetup(agent: Agent): WorkspaceDraftTabSetup {
  return {
    provider: agent.provider,
    cwd: agent.cwd,
    modeId: agent.currentModeId ?? agent.runtimeInfo?.modeId ?? null,
    model: agent.model ?? agent.runtimeInfo?.model ?? null,
    thinkingOptionId: agent.thinkingOptionId ?? agent.runtimeInfo?.thinkingOptionId ?? null,
    providerOptions: { ...agent.options },
  };
}
