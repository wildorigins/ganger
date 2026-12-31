import { isNetworkRequest } from "@ganger/protocol/network-request";
import { router } from "expo-router";
import type { AgentPermissionResponse } from "@ganger/protocol/agent-types";
import { getDesktopHost } from "@/desktop/host";
import { i18n } from "@/i18n/i18next";
import { approveAndMergeJob } from "@/job-review/actions";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { useSessionStore } from "@/stores/session-store";
import { buildHostJobRoute, buildHostReviewRoute } from "@/utils/host-routes";
import { sendOsNotification } from "@/utils/os-notifications";
import { notifyJob } from "./center";
import { NOTIFY_ACTION, singleQuestion, type PendingPermission } from "./model";

export interface NotificationAction {
  data: Record<string, unknown> | undefined;
  actionId: string;
  reply?: string;
}

function readString(data: Record<string, unknown> | undefined, key: string): string | null {
  const value = data?.[key];
  return typeof value === "string" && value.trim() ? value : null;
}

interface ActionContext {
  serverId: string;
  agentId: string;
  permissionId: string | null;
}

/**
 * The request the notification was about, or the newest one when that is gone. An address is only
 * ever allowed from the notification that named it.
 */
function pendingPermission(context: ActionContext) {
  const agent = useSessionStore.getState().sessions[context.serverId]?.agents.get(context.agentId);
  const pending = agent?.pendingPermissions ?? [];
  return (
    pending.find((request) => request.id === context.permissionId) ??
    pending.findLast((request) => !isNetworkRequest(request)) ??
    null
  );
}

/**
 * The response a notification gives a pending request: Approve takes the request's own allow
 * choice, a button answers a question with that option, and typed text answers it in words.
 */
export function buildPermissionResponse(
  permission: PendingPermission & { actions?: { id: string; behavior: string }[] },
  action: { actionId: string; reply?: string },
): AgentPermissionResponse | null {
  if (action.actionId === NOTIFY_ACTION.approve) {
    const allow = permission.actions?.find((choice) => choice.behavior === "allow");
    return allow ? { behavior: "allow", selectedActionId: allow.id } : { behavior: "allow" };
  }
  const question = singleQuestion(permission);
  if (!question) return null;
  let answer: string | null = null;
  if (action.actionId.startsWith(NOTIFY_ACTION.answerPrefix)) {
    const index = Number(action.actionId.slice(NOTIFY_ACTION.answerPrefix.length));
    answer = question.options[index]?.label ?? null;
  } else if (action.actionId === NOTIFY_ACTION.reply) {
    answer = action.reply?.trim() || null;
  }
  if (answer === null) return null;
  return {
    behavior: "allow",
    updatedInput: { ...permission.input, answers: { [question.header]: answer } },
  };
}

function openJob(context: ActionContext): void {
  router.navigate(buildHostJobRoute(context.serverId, context.agentId));
}

async function answerJob(context: ActionContext, action: NotificationAction): Promise<void> {
  const client = getHostRuntimeStore().getClient(context.serverId);
  if (!client) return openJob(context);
  const permission = pendingPermission(context);
  if (!permission) {
    // Nothing pending: typed text is the job's next instruction.
    if (action.actionId === NOTIFY_ACTION.reply && action.reply?.trim()) {
      await client.sendAgentMessage(context.agentId, action.reply.trim());
      return;
    }
    return openJob(context);
  }
  const response = buildPermissionResponse(permission, action);
  if (!response) return openJob(context);
  await client.respondToPermission(context.agentId, permission.id, response);
}

async function merge(context: ActionContext): Promise<void> {
  const session = useSessionStore.getState().sessions[context.serverId];
  const agent = session?.agents.get(context.agentId);
  const workspace = agent?.workspaceId ? session?.workspaces.get(agent.workspaceId) : undefined;
  const client = getHostRuntimeStore().getClient(context.serverId);
  if (!agent || !workspace || !client) return openJob(context);
  const job = agent.title?.trim() || i18n.t("notify.untitledJob");
  try {
    await approveAndMergeJob({
      client,
      serverId: context.serverId,
      workspaceId: workspace.id,
      cwd: workspace.workspaceDirectory,
      title: job,
      hasUncommittedChanges: workspace.gitRuntime?.isDirty === true,
    });
  } catch (error) {
    // Nobody is looking at the window, so the failure comes back the way the request came.
    await sendOsNotification({
      title: i18n.t("notify.mergeFailed", { job }),
      body: error instanceof Error ? error.message : "",
      data: { serverId: context.serverId, agentId: context.agentId },
    });
    return;
  }
  await notifyJob({
    event: "merged",
    serverId: context.serverId,
    agentId: context.agentId,
    workspaceId: workspace.id,
    jobTitle: agent.title,
    projectName: workspace.projectDisplayName,
    preview: null,
    permission: null,
    canMerge: false,
  });
}

export async function runNotificationAction(action: NotificationAction): Promise<void> {
  const serverId = readString(action.data, "serverId");
  const agentId = readString(action.data, "agentId");
  if (!serverId || !agentId) return;
  const context = { serverId, agentId, permissionId: readString(action.data, "permissionId") };
  switch (action.actionId) {
    case NOTIFY_ACTION.open:
      return openJob(context);
    case NOTIFY_ACTION.review:
      router.navigate(buildHostReviewRoute(serverId, agentId));
      return;
    case NOTIFY_ACTION.merge:
      return merge(context);
    default:
      return answerJob(context, action);
  }
}

function parseAction(payload: unknown): NotificationAction | null {
  if (typeof payload !== "object" || payload === null) return null;
  const record = payload as Record<string, unknown>;
  if (typeof record.actionId !== "string") return null;
  const data =
    typeof record.data === "object" && record.data !== null
      ? (record.data as Record<string, unknown>)
      : undefined;
  return {
    data,
    actionId: record.actionId,
    ...(typeof record.reply === "string" ? { reply: record.reply } : {}),
  };
}

/** Listens for what the user does in a desktop notification, for as long as the app runs. */
export function listenForNotificationActions(): () => void {
  let stop: (() => void) | undefined;
  let stopped = false;
  const subscription = getDesktopHost()?.events?.on?.("notification-action", (payload) => {
    const action = parseAction(payload);
    if (action) {
      void runNotificationAction(action).catch((error) =>
        console.warn("[Notify] The notification's action failed", error),
      );
    }
  });
  void Promise.resolve(subscription).then((unsubscribe) => {
    if (stopped) unsubscribe?.();
    else stop = unsubscribe;
    return;
  });
  return () => {
    stopped = true;
    stop?.();
  };
}
