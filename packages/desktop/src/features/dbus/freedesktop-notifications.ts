import { EventEmitter } from "node:events";
import { DbusConnection } from "./connection.js";
import type { DbusMessage, DbusValue, Variant } from "./wire.js";

/**
 * Desktop notifications through org.freedesktop.Notifications, which Wild OS's Plasma serves.
 * Electron's own notifications on Linux have no buttons and no reply field; the spec has both,
 * and Plasma adds a reply field to any notification that offers the "inline-reply" action.
 * https://specifications.freedesktop.org/notification-spec/latest/
 */

const SERVICE = {
  destination: "org.freedesktop.Notifications",
  path: "/org/freedesktop/Notifications",
  interface: "org.freedesktop.Notifications",
};

export const DEFAULT_ACTION = "default";
export const INLINE_REPLY_ACTION = "inline-reply";

export interface NotificationButton {
  id: string;
  label: string;
}

export interface FreedesktopNotification {
  appName: string;
  title: string;
  body: string;
  /** An icon name from the theme, or a file path. */
  icon: string;
  /** The desktop file, without ".desktop", so the server shows the app's own name and icon. */
  desktopEntry: string;
  buttons: readonly NotificationButton[];
  reply: { placeholder: string; submitLabel: string } | null;
  silent: boolean;
  urgency: "low" | "normal" | "critical";
}

export interface NotificationServerEvents {
  action: [id: number, actionId: string];
  reply: [id: number, text: string];
  closed: [id: number];
  /** The session bus connection ended, so this object can show nothing more. */
  disconnected: [];
}

const URGENCY = { low: 0, normal: 1, critical: 2 } as const;

function variant(signature: string, value: DbusValue): Variant {
  return { signature, value };
}

export function buildNotifyBody(
  notification: FreedesktopNotification,
  options: { inlineReply: boolean },
): DbusValue[] {
  const actions: string[] = [DEFAULT_ACTION, ""];
  for (const button of notification.buttons) actions.push(button.id, button.label);
  const hints: Array<[string, Variant]> = [
    ["desktop-entry", variant("s", notification.desktopEntry)],
    ["urgency", variant("y", URGENCY[notification.urgency])],
    ["suppress-sound", variant("b", notification.silent)],
  ];
  if (!notification.silent) hints.push(["sound-name", variant("s", "message-new-instant")]);
  if (notification.reply && options.inlineReply) {
    actions.push(INLINE_REPLY_ACTION, notification.reply.submitLabel);
    hints.push(
      ["x-kde-reply-placeholder-text", variant("s", notification.reply.placeholder)],
      ["x-kde-reply-submit-button-text", variant("s", notification.reply.submitLabel)],
    );
  }
  return [
    notification.appName,
    0,
    notification.icon,
    notification.title,
    notification.body,
    actions,
    hints,
    -1,
  ];
}

export class FreedesktopNotifications extends EventEmitter<NotificationServerEvents> {
  private constructor(
    private readonly connection: DbusConnection,
    readonly capabilities: ReadonlySet<string>,
  ) {
    super();
    connection.on("signal", (message: DbusMessage) => this.onSignal(message));
    connection.on("close", () => this.emit("disconnected"));
  }

  /** Null when no notification server answers, so the caller falls back to Electron's own. */
  static async open(
    connect = () => DbusConnection.connect(),
  ): Promise<FreedesktopNotifications | null> {
    let connection: DbusConnection | null = null;
    try {
      connection = await connect();
      await connection.addMatch(
        `type='signal',interface='${SERVICE.interface}',path='${SERVICE.path}'`,
      );
      const [capabilities] = await connection.call({ ...SERVICE, member: "GetCapabilities" });
      return new FreedesktopNotifications(
        connection,
        new Set((capabilities as string[] | undefined) ?? []),
      );
    } catch {
      connection?.close();
      return null;
    }
  }

  get supportsButtons(): boolean {
    return this.capabilities.has("actions");
  }

  get supportsInlineReply(): boolean {
    return this.capabilities.has("inline-reply");
  }

  async show(notification: FreedesktopNotification): Promise<number> {
    const [id] = await this.connection.call({
      ...SERVICE,
      member: "Notify",
      signature: "susssasa{sv}i",
      body: buildNotifyBody(notification, { inlineReply: this.supportsInlineReply }),
    });
    return Number(id);
  }

  async close(id: number): Promise<void> {
    await this.connection.call({
      ...SERVICE,
      member: "CloseNotification",
      signature: "u",
      body: [id],
    });
  }

  dispose(): void {
    this.connection.close();
  }

  private onSignal(message: DbusMessage): void {
    if (message.interface !== SERVICE.interface) return;
    const id = Number(message.body[0]);
    if (message.member === "ActionInvoked") this.emit("action", id, String(message.body[1]));
    else if (message.member === "NotificationReplied")
      this.emit("reply", id, String(message.body[1]));
    else if (message.member === "NotificationClosed") this.emit("closed", id);
  }
}
