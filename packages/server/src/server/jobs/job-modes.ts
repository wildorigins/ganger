import { JOB_ACTIONS, type JobAction, type JobPermissions } from "@ganger/protocol/jobs";
import type { AgentProvider } from "../agent/agent-sdk-types.js";

/**
 * The mode in which each provider asks before acting, and the modes that already ask. Ganger can
 * only hold a job to "Ask first" or "Never" when the agent asks: a mode that acts on its own
 * (Claude's auto or bypass, Codex's full access or auto-review) never shows Ganger the request.
 */
const ASKING_MODES: Partial<Record<AgentProvider, { mode: string; asks: readonly string[] }>> = {
  // "default" is Claude's Ask first; plan mode changes nothing, so it can stay.
  claude: { mode: "default", asks: ["default", "plan"] },
  // Codex's default approval flow asks before anything outside its sandbox; full access never
  // asks, and auto-review hands the approvals to a reviewer agent instead of the user.
  codex: { mode: "auto", asks: ["auto"] },
};

/** Whether any of the job's levels needs the agent to ask before it acts. */
export function jobNeedsAsking(permissions: JobPermissions): boolean {
  return JOB_ACTIONS.some((action) => permissions[action] !== "allowed");
}

/**
 * The mode to switch an agent to so its job's levels hold, or null when it already asks or its
 * provider has no such mode. An unset mode is the provider's default, which does not ask.
 */
export function askingModeFor(
  provider: AgentProvider,
  currentModeId: string | null | undefined,
): string | null {
  const modes = ASKING_MODES[provider];
  if (!modes) return null;
  if (currentModeId && modes.asks.includes(currentModeId)) return null;
  return modes.mode;
}

/** Modes that act on their own for some actions only. The rest act on their own for every one. */
const ACTS_ALONE_ON: Partial<Record<AgentProvider, Record<string, readonly JobAction[]>>> = {
  claude: { acceptEdits: ["edit"] },
};

/** The actions a job never allows that its agent could still take in this mode, unseen. */
export function neverActionsOpenIn(
  provider: AgentProvider,
  modeId: string,
  permissions: JobPermissions,
): JobAction[] {
  if (askingModeFor(provider, modeId) === null) return [];
  const actions = ACTS_ALONE_ON[provider]?.[modeId] ?? JOB_ACTIONS;
  return actions.filter((action) => permissions[action] === "never");
}
