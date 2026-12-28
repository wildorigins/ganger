import { isChatAgent } from "@ganger/protocol/agent-labels";
import { boardColumnForAgent, jobsBeingReviewed } from "@/board/board-model";
import type { Agent, SessionState } from "@/stores/session-store";

export type ShellTabStatus = "working" | "needs-you" | "review" | null;

/** What a tab's mark says. A finished chat has nothing to review, so it shows none. */
export function shellTabStatus(agent: Agent, agents: ReadonlyMap<string, Agent>): ShellTabStatus {
  if (agent.archivedAt) return null;
  const { column } = boardColumnForAgent({
    ...agent,
    pendingPermissionCount: agent.pendingPermissions.length,
    serverLabel: "",
  });
  if (column === "needs-you") return "needs-you";
  if (column === "working" || column === "up-next") return "working";
  if (column !== "review" || isChatAgent(agent.labels)) return null;
  return jobsBeingReviewed(agents.values()).has(agent.id) ? "working" : "review";
}

export interface ShellTabInfo {
  title: string | null;
  provider: string | null;
  workspaceId: string | null;
  status: ShellTabStatus;
  /** Set once the host has said what the agent is. */
  loaded: boolean;
  archived: boolean;
}

export function readShellTabInfo(
  sessions: Record<string, SessionState>,
  serverId: string,
  agentId: string,
): ShellTabInfo {
  const agents = sessions[serverId]?.agents;
  const agent = agents?.get(agentId);
  if (!agents || !agent) {
    return {
      title: null,
      provider: null,
      workspaceId: null,
      status: null,
      loaded: false,
      archived: false,
    };
  }
  return {
    title: agent.title?.trim() || null,
    provider: agent.provider,
    workspaceId: agent.workspaceId ?? null,
    status: shellTabStatus(agent, agents),
    loaded: true,
    archived: Boolean(agent.archivedAt),
  };
}
