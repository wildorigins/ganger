import type { AgentAddress } from "./addresses.js";
export const PARENT_SERVER_ID_LABEL = "ganger.parent-server-id";
export const PARENT_AGENT_ID_LABEL = "ganger.parent-agent-id";
/** Holds the id of the terminal a chat is open in. Until it goes, only that terminal writes to it. */
export const OPEN_IN_TERMINAL_LABEL = "ganger.open-in-terminal";
/** "1" on an agent that is a conversation rather than a job, so it stays off the board. */
export const CHAT_LABEL = "ganger.chat";
/** Set while an agent has a name its user typed. Holds the automatic title that name replaced. */
export const AUTOMATIC_TITLE_LABEL = "ganger.automatic-title";
const OPEN_AGENT_TAB_LABEL_PREFIX = "ganger.open-agent-tab.";

export function getOpenAgentTabLabel(clientId: string): string {
  return `${OPEN_AGENT_TAB_LABEL_PREFIX}${clientId}`;
}

export function isOpenAgentTabLabel(label: string): boolean {
  return label.startsWith(OPEN_AGENT_TAB_LABEL_PREFIX);
}

/** A chat made into a job keeps the label with another value: a label can't be removed by a client. */
export function isChatAgent(labels: Record<string, string> | null | undefined): boolean {
  return labels?.[CHAT_LABEL] === "1";
}

export interface AgentLabelSource {
  labels?: Record<string, unknown> | null;
}

export function getParentAgentIdFromLabels(labels: Record<string, unknown> | null | undefined) {
  const parentAgentId = labels?.[PARENT_AGENT_ID_LABEL];
  return typeof parentAgentId === "string" && parentAgentId.trim().length > 0
    ? parentAgentId.trim()
    : null;
}

export function isDelegatedAgent(agent: AgentLabelSource): boolean {
  return getParentAgentIdFromLabels(agent.labels) !== null;
}

export function hasOpenAgentTab(labels: Record<string, unknown> | null | undefined): boolean {
  return Object.entries(labels ?? {}).some(
    ([label, value]) => isOpenAgentTabLabel(label) && value === "true",
  );
}

// Absent parent server label means the same host.
export function getParentAddressFromLabels(
  labels: Record<string, unknown> | null | undefined,
  serverId: string,
): AgentAddress | null {
  const agentId = getParentAgentIdFromLabels(labels);
  if (!agentId) return null;
  const parentServerId = labels?.[PARENT_SERVER_ID_LABEL];
  return {
    serverId:
      typeof parentServerId === "string" && parentServerId.trim()
        ? parentServerId.trim()
        : serverId,
    agentId,
  };
}
export function parentAddressLabels(parent: AgentAddress): Record<string, string> {
  return { [PARENT_AGENT_ID_LABEL]: parent.agentId, [PARENT_SERVER_ID_LABEL]: parent.serverId };
}

/** On a job this PC gave to another one: that PC's name. The job itself is listed there. */
export const MOVED_TO_LABEL = "ganger.moved-to";
/** On the version of a job the user did not keep, after two PCs both went on with it. */
export const OTHER_VERSION_LABEL = "ganger.other-version";
