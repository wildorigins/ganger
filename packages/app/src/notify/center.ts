import {
  isQuietTime,
  quietTimeEndsAt,
  resolveNotificationSettings,
  type NotificationSettings,
} from "@ganger/protocol/notification-settings";
import { i18n } from "@/i18n/i18next";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { useSessionStore } from "@/stores/session-store";
import { sendOsNotification } from "@/utils/os-notifications";
import {
  buildJobNotification,
  isEventEnabled,
  type JobEvent,
  type JobNotificationInput,
  type PendingPermission,
} from "./model";

/**
 * Raises the desktop notification for a job event, as the user's notification settings say:
 * only the events they asked for, with sound only if they want it, and nothing on screen in
 * quiet hours. What arrives in quiet hours waits, and shows when the window ends if the job
 * still needs it; the board lists it either way.
 */

const SETTINGS_TTL_MS = 30_000;

const settingsCache = new Map<string, { at: number; settings: NotificationSettings }>();
const waiting = new Map<string, JobNotificationInput>();
let waitTimer: ReturnType<typeof setTimeout> | null = null;

export async function loadNotificationSettings(serverId: string): Promise<NotificationSettings> {
  const cached = settingsCache.get(serverId);
  if (cached && Date.now() - cached.at < SETTINGS_TTL_MS) return cached.settings;
  const client = getHostRuntimeStore().getClient(serverId);
  try {
    const result = await client?.getDaemonConfig();
    const settings = resolveNotificationSettings(result?.config.notifications);
    settingsCache.set(serverId, { at: Date.now(), settings });
    return settings;
  } catch {
    return cached?.settings ?? resolveNotificationSettings(undefined);
  }
}

/** Forget what was read, so a change on the settings page counts from the next event. */
export function forgetNotificationSettings(serverId?: string): void {
  if (serverId) settingsCache.delete(serverId);
  else settingsCache.clear();
}

async function show(input: JobNotificationInput, settings: NotificationSettings): Promise<void> {
  const notification = buildJobNotification(input, i18n.t.bind(i18n));
  await sendOsNotification({ ...notification, silent: !settings.playSound });
}

/** Whether a job still wants the user once quiet hours are over. */
function stillRelevant(input: JobNotificationInput): boolean {
  const agent = useSessionStore.getState().sessions[input.serverId]?.agents.get(input.agentId);
  if (!agent || agent.archivedAt) return false;
  if (input.event === "needs-you") {
    return agent.pendingPermissions.length > 0 || agent.attentionReason === "permission";
  }
  if (input.event === "ready") return agent.requiresAttention === true;
  return true;
}

function scheduleWaiting(settings: NotificationSettings): void {
  if (waitTimer) clearTimeout(waitTimer);
  const endsAt = quietTimeEndsAt(settings.quietHours, new Date());
  const delay = endsAt ? Math.max(0, endsAt.getTime() - Date.now()) : 0;
  waitTimer = setTimeout(() => void releaseWaiting(), delay);
}

async function releaseWaiting(): Promise<void> {
  waitTimer = null;
  const held = [...waiting.values()];
  waiting.clear();
  for (const input of held) {
    forgetNotificationSettings(input.serverId);
    const settings = await loadNotificationSettings(input.serverId);
    if (isQuietTime(settings.quietHours, new Date())) {
      // The window moved while these waited; they wait for the new end.
      waiting.set(`${input.serverId}:${input.agentId}:${input.event}`, input);
      scheduleWaiting(settings);
      continue;
    }
    if (isEventEnabled(settings, input.event) && stillRelevant(input)) await show(input, settings);
  }
}

export async function notifyJob(input: JobNotificationInput): Promise<void> {
  const settings = await loadNotificationSettings(input.serverId);
  if (!isEventEnabled(settings, input.event)) return;
  if (isQuietTime(settings.quietHours, new Date())) {
    // One waiting notification per job and event: the latest says the most.
    waiting.set(`${input.serverId}:${input.agentId}:${input.event}`, input);
    scheduleWaiting(settings);
    return;
  }
  await show(input, settings);
}

function eventForReason(reason: "finished" | "error" | "permission"): JobEvent {
  if (reason === "permission") return "needs-you";
  if (reason === "error") return "failed";
  return "ready";
}

/** The daemon's attention signal for an agent, told as a job notification. */
export async function notifyJobAttention(input: {
  serverId: string;
  agentId: string;
  reason: "finished" | "error" | "permission";
  preview: string | null;
  permission: PendingPermission | null;
}): Promise<void> {
  const session = useSessionStore.getState().sessions[input.serverId];
  const agent = session?.agents.get(input.agentId);
  const workspace = agent?.workspaceId ? session?.workspaces.get(agent.workspaceId) : undefined;
  await notifyJob({
    event: eventForReason(input.reason),
    serverId: input.serverId,
    agentId: input.agentId,
    workspaceId: agent?.workspaceId ?? null,
    jobTitle: agent?.title ?? null,
    projectName: agent?.projectPlacement?.projectName ?? workspace?.projectDisplayName ?? null,
    // The agent's own error says more than the daemon's general one.
    preview: input.reason === "error" ? (agent?.lastError ?? input.preview) : input.preview,
    permission: input.reason === "permission" ? input.permission : null,
    canMerge: workspace?.workspaceKind === "worktree",
  });
}
