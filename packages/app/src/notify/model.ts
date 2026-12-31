import type { TFunction } from "i18next";
import type { NotificationSettings } from "@ganger/protocol/notification-settings";
import { networkRequestHost } from "@ganger/protocol/network-request";
import { parseQuestionFormQuestions } from "@/components/question-form-card-core";

/** What happened to a job that is worth telling the user about. */
export type JobEvent = "needs-you" | "ready" | "failed" | "merged";

export interface PendingPermission {
  id: string;
  name?: string;
  kind: string;
  title?: string;
  description?: string;
  input?: Record<string, unknown>;
}

export interface JobNotificationInput {
  event: JobEvent;
  serverId: string;
  agentId: string;
  workspaceId: string | null;
  jobTitle: string | null;
  projectName: string | null;
  /** What the daemon said: the agent's last words, the permission it wants, or the error. */
  preview: string | null;
  permission: PendingPermission | null;
  /** A job in its own worktree can be merged straight from the notification. */
  canMerge: boolean;
}

export interface NotificationButton {
  id: string;
  label: string;
  /** Brings Ganger forward, for a button that opens something rather than acting quietly. */
  focus: boolean;
}

export interface JobNotification {
  title: string;
  body: string;
  data: Record<string, string>;
  buttons: NotificationButton[];
  reply: { placeholder: string; submitLabel: string } | null;
  urgency: "normal" | "critical";
}

/** Button ids the notification sends back. */
export const NOTIFY_ACTION = {
  approve: "approve",
  open: "open",
  review: "review",
  merge: "merge",
  reply: "reply",
  answerPrefix: "answer:",
} as const;

// A notification has room for a few buttons; a question with more options opens the job.
const MAX_ANSWER_BUTTONS = 3;

export function isEventEnabled(settings: NotificationSettings, event: JobEvent): boolean {
  switch (event) {
    case "needs-you":
      return settings.jobNeedsMe;
    case "ready":
      return settings.jobReadyToReview;
    case "failed":
      return settings.jobFailed;
    case "merged":
      return settings.jobMerged;
  }
}

/** The single question a permission asks, when the notification can answer it. */
export function singleQuestion(permission: PendingPermission | null) {
  if (permission?.kind !== "question") return null;
  const questions = parseQuestionFormQuestions(permission.input);
  if (!questions || questions.length !== 1) return null;
  const [question] = questions;
  return question.multiSelect ? null : question;
}

function needsYouParts(input: JobNotificationInput, t: TFunction) {
  const reply = { placeholder: t("notify.replyPlaceholder"), submitLabel: t("notify.send") };
  const open: NotificationButton = {
    id: NOTIFY_ACTION.open,
    label: t("notify.answer"),
    focus: true,
  };
  const question = singleQuestion(input.permission);
  if (question) {
    const answers = question.options.slice(0, MAX_ANSWER_BUTTONS).map((option, index) => ({
      id: `${NOTIFY_ACTION.answerPrefix}${index}`,
      label: option.label,
      focus: false,
    }));
    return {
      body: question.question,
      buttons: answers.length > 0 ? answers : [open],
      reply,
    };
  }
  if (input.permission && input.permission.kind !== "question") {
    const { name = "", input: asked } = input.permission;
    const host = networkRequestHost({ name, input: asked });
    if (host) {
      return {
        body: t("network.request.question", { host }),
        buttons: [
          { id: NOTIFY_ACTION.approve, label: t("network.request.once"), focus: false },
          open,
        ],
        reply: null,
      };
    }
    return {
      body:
        input.permission.description?.trim() ||
        input.permission.title?.trim() ||
        input.preview ||
        t("notify.waitingBody"),
      buttons: [{ id: NOTIFY_ACTION.approve, label: t("notify.approve"), focus: false }, open],
      reply: null,
    };
  }
  // A question the notification cannot answer, or a job that stopped to ask in its own words.
  return {
    body: input.preview || t("notify.waitingBody"),
    buttons: [open],
    reply: input.permission ? null : reply,
  };
}

export function buildJobNotification(input: JobNotificationInput, t: TFunction): JobNotification {
  const job = input.jobTitle?.trim() || t("notify.untitledJob");
  const data: Record<string, string> = {
    serverId: input.serverId,
    agentId: input.agentId,
    event: input.event,
    ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
    ...(input.permission ? { permissionId: input.permission.id } : {}),
  };
  switch (input.event) {
    case "needs-you": {
      const parts = needsYouParts(input, t);
      return { title: t("notify.needsYou", { job }), data, urgency: "critical", ...parts };
    }
    case "ready":
      return {
        title: t("notify.readyToReview", { job }),
        body: input.preview || t("notify.readyBody"),
        data,
        buttons: [
          { id: NOTIFY_ACTION.review, label: t("notify.review"), focus: true },
          ...(input.canMerge
            ? [{ id: NOTIFY_ACTION.merge, label: t("notify.approveAndMerge"), focus: false }]
            : []),
        ],
        reply: null,
        urgency: "normal",
      };
    case "failed":
      return {
        title: t("notify.stopped", { job }),
        body: input.preview || t("notify.stoppedBody"),
        data,
        buttons: [{ id: NOTIFY_ACTION.open, label: t("notify.openJob"), focus: true }],
        reply: null,
        urgency: "normal",
      };
    case "merged":
      return {
        title: t("notify.merged", { job }),
        body: input.projectName ? t("notify.mergedBody", { project: input.projectName }) : "",
        data,
        buttons: [],
        reply: null,
        urgency: "normal",
      };
  }
}
