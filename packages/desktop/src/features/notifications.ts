import path from "node:path";
import { existsSync } from "node:fs";
import { app, BrowserWindow, Notification, ipcMain, nativeImage } from "electron";
import { getDesktopSettingsStore } from "../settings/desktop-settings-electron.js";
import {
  DEFAULT_ACTION,
  FreedesktopNotifications,
  INLINE_REPLY_ACTION,
  type NotificationButton,
} from "./dbus/freedesktop-notifications.js";

interface NotificationClickPayload {
  data?: Record<string, unknown>;
}

/** What a button or the reply field asks for, sent to the window that raised the notification. */
interface NotificationActionPayload {
  data?: Record<string, unknown>;
  actionId: string;
  reply?: string;
}

interface DesktopButton extends NotificationButton {
  /** Brings Ganger forward, for a button that opens something rather than acting quietly. */
  focus: boolean;
}

export interface DesktopNotificationRequest {
  title: string;
  body?: string;
  data?: Record<string, unknown>;
  buttons: DesktopButton[];
  reply: { placeholder: string; submitLabel: string } | null;
  silent: boolean | null;
  urgency: "low" | "normal" | "critical";
}

const activeNotifications = new Set<Notification>();

function toTrimmedString(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function toRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function toButtons(value: unknown): DesktopButton[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    const record = toRecord(entry);
    const id = toTrimmedString(record?.id);
    const label = toTrimmedString(record?.label);
    if (!id || !label || id === DEFAULT_ACTION || id === INLINE_REPLY_ACTION) return [];
    return [{ id, label, focus: record?.focus === true }];
  });
}

function toReply(value: unknown): DesktopNotificationRequest["reply"] {
  const record = toRecord(value);
  const placeholder = toTrimmedString(record?.placeholder);
  const submitLabel = toTrimmedString(record?.submitLabel);
  return placeholder && submitLabel ? { placeholder, submitLabel } : null;
}

export function parseNotificationRequest(input: unknown): DesktopNotificationRequest | null {
  const record = toRecord(input);
  const title = toTrimmedString(record?.title);
  if (!title) return null;
  const urgency = record?.urgency;
  return {
    title,
    body: toTrimmedString(record?.body) ?? undefined,
    data: toRecord(record?.data),
    buttons: toButtons(record?.buttons),
    reply: toReply(record?.reply),
    silent: typeof record?.silent === "boolean" ? record.silent : null,
    urgency: urgency === "low" || urgency === "critical" ? urgency : "normal",
  };
}

function getNotificationIconPath(): string | null {
  const candidates = [
    path.resolve(__dirname, "../assets/icon.png"),
    path.resolve(__dirname, "../assets/64x64.png"),
    path.resolve(__dirname, "../assets/128x128.png"),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

function getNotificationIcon(): Electron.NativeImage | null {
  const iconPath = getNotificationIconPath();
  if (!iconPath) return null;
  const icon = nativeImage.createFromPath(iconPath);
  return icon.isEmpty() ? null : icon;
}

function focusWindow(sender: Electron.WebContents | null): BrowserWindow | null {
  const fromSender = sender && !sender.isDestroyed() ? BrowserWindow.fromWebContents(sender) : null;
  const win = fromSender ?? BrowserWindow.getAllWindows()[0] ?? null;
  if (!win || win.isDestroyed()) {
    return null;
  }
  win.show();
  if (win.isMinimized()) {
    win.restore();
  }
  win.focus();
  return win;
}

function sendToWindow(
  sender: Electron.WebContents,
  channel: string,
  payload: NotificationClickPayload | NotificationActionPayload,
): void {
  const target = sender.isDestroyed()
    ? (BrowserWindow.getAllWindows()[0]?.webContents ?? null)
    : sender;
  target?.send(channel, payload);
}

function click(sender: Electron.WebContents, data: Record<string, unknown> | undefined): void {
  focusWindow(sender);
  if (data && Object.keys(data).length > 0) {
    sendToWindow(sender, "ganger:event:notification-click", { data });
  }
}

function act(
  sender: Electron.WebContents,
  request: DesktopNotificationRequest,
  actionId: string,
  reply?: string,
): void {
  if (request.buttons.find((button) => button.id === actionId)?.focus) focusWindow(sender);
  sendToWindow(sender, "ganger:event:notification-action", {
    data: request.data,
    actionId,
    ...(reply !== undefined ? { reply } : {}),
  });
}

/**
 * Linux shows notifications through the desktop's own notification server, which has buttons
 * and, on Plasma, a reply field. The connection opens on the first notification and is kept.
 */
let linuxServer: Promise<FreedesktopNotifications | null> | null = null;
const linuxNotifications = new Map<
  number,
  { sender: Electron.WebContents; request: DesktopNotificationRequest }
>();

function getLinuxServer(): Promise<FreedesktopNotifications | null> {
  if (process.platform !== "linux") return Promise.resolve(null);
  linuxServer ??= FreedesktopNotifications.open().then((server) => {
    // Nothing answered yet, perhaps because the desktop is still starting: ask again next time.
    if (!server) linuxServer = null;
    server?.on("action", (id, actionId) => {
      const shown = linuxNotifications.get(id);
      if (!shown || actionId === INLINE_REPLY_ACTION) return;
      if (actionId === DEFAULT_ACTION) click(shown.sender, shown.request.data);
      else act(shown.sender, shown.request, actionId);
    });
    server?.on("reply", (id, text) => {
      const shown = linuxNotifications.get(id);
      if (shown) act(shown.sender, shown.request, "reply", text);
    });
    server?.on("closed", (id) => linuxNotifications.delete(id));
    // A restarted notification service or session bus is found again on the next notification.
    server?.on("disconnected", () => {
      linuxServer = null;
      linuxNotifications.clear();
    });
    return server;
  });
  return linuxServer;
}

async function showOnLinux(
  server: FreedesktopNotifications,
  sender: Electron.WebContents,
  request: DesktopNotificationRequest,
  silent: boolean,
): Promise<boolean> {
  const id = await server.show({
    appName: app.name,
    title: request.title,
    body: request.body ?? "",
    // The Wild OS icon theme's mark, as the launcher shows it; main.ts names the desktop file.
    icon: "wildos-ganger",
    desktopEntry: "Ganger",
    buttons: server.supportsButtons ? request.buttons : [],
    reply: request.reply,
    silent,
    urgency: request.urgency,
  });
  linuxNotifications.set(id, { sender, request });
  return true;
}

function showWithElectron(
  sender: Electron.WebContents,
  request: DesktopNotificationRequest,
  silent: boolean,
): boolean {
  if (!Notification.isSupported()) {
    return false;
  }
  const icon = getNotificationIcon();
  // Buttons and a reply field show on macOS and Windows; elsewhere a click opens the job.
  const notification = new Notification({
    title: request.title,
    ...(request.body ? { body: request.body } : {}),
    ...(icon ? { icon } : {}),
    silent,
    actions: request.buttons.map((button) => ({ type: "button" as const, text: button.label })),
    ...(request.reply ? { hasReply: true, replyPlaceholder: request.reply.placeholder } : {}),
  });

  activeNotifications.add(notification);

  notification.on("click", () => {
    click(sender, request.data);
    activeNotifications.delete(notification);
  });

  notification.on("action", (_event, index) => {
    const button = request.buttons[index];
    if (button) act(sender, request, button.id);
    activeNotifications.delete(notification);
  });

  notification.on("reply", (_event, reply) => {
    act(sender, request, "reply", reply);
    activeNotifications.delete(notification);
  });

  notification.on("close", () => {
    activeNotifications.delete(notification);
  });

  notification.show();
  return true;
}

/**
 * macOS requires a notification to have been shown at least once before
 * the app appears in System Preferences > Notifications. We fire a
 * silent no-op notification during startup to ensure registration.
 */
export function ensureNotificationCenterRegistration(): void {
  if (process.platform !== "darwin" || !Notification.isSupported()) {
    return;
  }

  const probe = new Notification({ title: app.name, silent: true });
  probe.on("show", () => probe.close());
  setTimeout(() => probe.close(), 2_000);
  probe.show();
}

export function registerNotificationHandlers(): void {
  ipcMain.handle("ganger:notification:isSupported", async () => {
    return (await getLinuxServer()) !== null || Notification.isSupported();
  });

  ipcMain.handle("ganger:notification:send", async (event, rawInput?: unknown) => {
    const request = parseNotificationRequest(rawInput);
    if (!request) {
      return false;
    }
    const silent =
      request.silent ?? !(await getDesktopSettingsStore().get()).notifications.playSound;
    const server = await getLinuxServer();
    if (server) {
      try {
        return await showOnLinux(server, event.sender, request, silent);
      } catch {
        // A server that stopped answering leaves Electron's own notification to try.
      }
    }
    return showWithElectron(event.sender, request, silent);
  });
}
