import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { BrowserKeyboardPolicy } from "./features/browser-keyboard/index.js";
import type { DesktopWindowChromeMode } from "./window/chrome.js";

// This preload runs in Electron's sandbox and is tsc-compiled (not bundled), so it MUST
// NOT emit any runtime module load other than "electron" — a require() of a local or
// third-party module throws and aborts the preload before exposeInMainWorld runs, leaving
// window.gangerDesktop undefined (the 0.1.108 regression, #2103). Keep this literal in sync
// with GANGER_BROWSER_PROFILE_PARTITION in features/browser-profile.ts; preload-sandbox.test.ts
// guards both the no-local-import rule and this drift. Type-only imports are fine (erased at emit).
const GANGER_BROWSER_PROFILE_PARTITION = "persist:ganger-browser";

type EventHandler = (payload: unknown) => void;

function readWindowChromeMode(): DesktopWindowChromeMode {
  const prefix = "--ganger-window-chrome-mode=";
  const value = process.argv.find((argument) => argument.startsWith(prefix))?.slice(prefix.length);
  if (value === "native-mac" || value === "custom-windows" || value === "custom-linux") {
    return value;
  }
  // COMPAT(windowChromeMode): added in v0.5.3; remove after 2026-11-25.
  if (process.platform === "darwin") return "native-mac";
  return process.platform === "linux" ? "custom-linux" : "custom-windows";
}

interface AttachedBrowserRegistration {
  browserId: string;
  workspaceId: string;
  webContentsId: number;
}

contextBridge.exposeInMainWorld("gangerDesktop", {
  platform: process.platform,
  windowChromeMode: readWindowChromeMode(),
  /** The answer the window opened with. `events.on("reduced-motion")` follows it. */
  reducedMotion: process.argv.includes("--ganger-reduced-motion=true"),
  invoke: (command: string, args?: Record<string, unknown>) =>
    ipcRenderer.invoke("ganger:invoke", command, args),
  getPendingOpenProject: () =>
    ipcRenderer.invoke("ganger:get-pending-open-project") as Promise<string | null>,
  startup: {
    report: (state: Record<string, unknown>) => ipcRenderer.send("ganger:startup:report", state),
    ready: () => ipcRenderer.send("ganger:startup:ready"),
  },
  agentNavigation: {
    ready: () =>
      ipcRenderer.invoke("ganger:agent-navigation:ready") as Promise<{
        serverId: string;
        agentId: string;
      } | null>,
  },
  events: {
    on: (event: string, handler: EventHandler): Promise<() => void> => {
      const listener = (_ipcEvent: Electron.IpcRendererEvent, payload: unknown) => {
        handler(payload);
      };
      ipcRenderer.on(`ganger:event:${event}`, listener);
      return Promise.resolve(() => {
        ipcRenderer.removeListener(`ganger:event:${event}`, listener);
      });
    },
  },
  window: {
    openNew: (options?: { pendingOpenProjectPath?: string | null }) =>
      ipcRenderer.invoke("ganger:window:openNew", options),
    getCurrentWindow: () => ({
      minimize: () => ipcRenderer.invoke("ganger:window:minimize"),
      close: () => ipcRenderer.invoke("ganger:window:close"),
      toggleMaximize: () => ipcRenderer.invoke("ganger:window:toggleMaximize"),
      isMaximized: () => ipcRenderer.invoke("ganger:window:isMaximized"),
      setFullscreen: (fullscreen: boolean) =>
        ipcRenderer.invoke("ganger:window:setFullscreen", fullscreen),
      isFullscreen: () => ipcRenderer.invoke("ganger:window:isFullscreen"),
      updateChrome: (update: { backgroundColor?: string; trafficLightOffsetY?: number }) =>
        ipcRenderer.invoke("ganger:window:updateChrome", update),
      onResized: (handler: EventHandler): (() => void) => {
        const listener = (_ipcEvent: Electron.IpcRendererEvent, payload: unknown) => {
          handler(payload);
        };
        ipcRenderer.on("ganger:window:resized", listener);
        return () => {
          ipcRenderer.removeListener("ganger:window:resized", listener);
        };
      },
      setBadgeCount: (count?: number) => ipcRenderer.invoke("ganger:window:setBadgeCount", count),
    }),
  },
  dialog: {
    ask: (message: string, options?: Record<string, unknown>) =>
      ipcRenderer.invoke("ganger:dialog:ask", message, options),
    askWithCheckbox: (message: string, options: Record<string, unknown>) =>
      ipcRenderer.invoke("ganger:dialog:askWithCheckbox", message, options),
    open: (options?: Record<string, unknown>) => ipcRenderer.invoke("ganger:dialog:open", options),
  },
  notification: {
    isSupported: () => ipcRenderer.invoke("ganger:notification:isSupported"),
    sendNotification: (payload: { title: string; body?: string; [key: string]: unknown }) =>
      ipcRenderer.invoke("ganger:notification:send", payload),
  },
  opener: {
    openUrl: (url: string) => ipcRenderer.invoke("ganger:opener:openUrl", url),
  },
  agentSetup: {
    installable: () => ipcRenderer.invoke("ganger:agent-setup:installable"),
    install: (provider: string) => ipcRenderer.invoke("ganger:agent-setup:install", provider),
    signIn: (provider: string) => ipcRenderer.invoke("ganger:agent-setup:sign-in", provider),
    isSignedIn: (provider: string) => ipcRenderer.invoke("ganger:agent-setup:signed-in", provider),
  },
  leaving: {
    answer: (isAsking: boolean) => ipcRenderer.invoke("ganger:leaving:answer", isAsking),
    finish: () => ipcRenderer.invoke("ganger:leaving:finish"),
    cancel: () => ipcRenderer.invoke("ganger:leaving:cancel"),
  },
  fonts: {
    monospaced: () => ipcRenderer.invoke("ganger:fonts:monospaced"),
  },
  editor: {
    listTargets: (input?: { workspacePath?: string }) =>
      ipcRenderer.invoke("ganger:editor:listTargets", input),
    openTarget: (input: {
      editorId: string;
      workspacePath: string;
      filePath?: string;
      line?: number;
      column?: number;
    }) => ipcRenderer.invoke("ganger:editor:openTarget", input),
  },
  webUtils: {
    getPathForFile: (file: File) => webUtils.getPathForFile(file),
  },
  menu: {
    showContextMenu: (input?: Record<string, unknown>) =>
      ipcRenderer.invoke("ganger:menu:showContextMenu", input),
    setCapturingShortcut: (capturing: boolean) =>
      ipcRenderer.invoke("ganger:menu:set-capturing-shortcut", capturing),
  },
  browser: {
    setShortcutPolicy: (input: BrowserKeyboardPolicy) =>
      ipcRenderer.invoke("ganger:browser:set-shortcut-policy", input),
    profilePartition: GANGER_BROWSER_PROFILE_PARTITION,
    registerAttachedBrowser: (input: AttachedBrowserRegistration) =>
      ipcRenderer.invoke("ganger:browser:register-attached", input),
    unregisterWorkspaceBrowser: (browserId: string) =>
      ipcRenderer.invoke("ganger:browser:unregister-workspace-browser", browserId),
    setWorkspaceActiveBrowser: (input: { workspaceId: string; browserId: string | null }) =>
      ipcRenderer.invoke("ganger:browser:set-workspace-active-browser", input),
    focus: (browserId: string) => ipcRenderer.invoke("ganger:browser:focus", browserId),
    openDevTools: (browserId: string) =>
      ipcRenderer.invoke("ganger:browser:open-devtools", browserId),
    clearProfile: (legacyBrowserIds: string[]) =>
      ipcRenderer.invoke("ganger:browser:clear-profile", legacyBrowserIds),
    executeAutomationCommand: (request: Record<string, unknown>) =>
      ipcRenderer.invoke("ganger:browser:execute-automation-command", request),
    captureElement: (
      browserId: string,
      rect: { x: number; y: number; width: number; height: number },
    ) => ipcRenderer.invoke("ganger:browser:capture-element", browserId, rect),
    copyElement: (payload: { text?: string; imageDataUrl?: string }) =>
      ipcRenderer.invoke("ganger:browser:copy-element", payload),
  },
});
