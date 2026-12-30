import { watch, type FSWatcher } from "node:fs";
import os from "node:os";
import path from "node:path";
import { app, systemPreferences, type BrowserWindow } from "electron";
import { prefersReducedMotion } from "./splash/splash-platform.js";

const SETTLE_MS = 200;

/** Whether the desktop asks for less motion, the way the opening screen reads it. */
export function readReducedMotion(): boolean {
  let system = false;
  try {
    system = systemPreferences.getAnimationSettings().prefersReducedMotion;
  } catch {
    // Not every platform answers, and one that does not has not asked for less.
  }
  return prefersReducedMotion({ systemPrefersReducedMotion: system });
}

export function reducedMotionArgument(): string {
  return `--ganger-reduced-motion=${readReducedMotion()}`;
}

/**
 * Tells a window when the setting changes. KDE and Wild OS replace kdeglobals rather than write
 * into it, so the folder is what is watched.
 */
export function followReducedMotion(win: BrowserWindow): void {
  let sent: boolean | null = null;
  const send = () => {
    const reduced = readReducedMotion();
    if (win.isDestroyed() || reduced === sent) return;
    sent = reduced;
    win.webContents.send("ganger:event:reduced-motion", reduced);
  };
  // A page loaded again still has the answer its window started with.
  win.webContents.on("did-finish-load", () => {
    sent = null;
    send();
  });
  if (process.platform !== "linux") return;

  let timer: NodeJS.Timeout | null = null;
  let watcher: FSWatcher | null = null;
  try {
    const folder = process.env.XDG_CONFIG_HOME?.trim() || path.join(os.homedir(), ".config");
    watcher = watch(folder, (_event, name) => {
      if (name !== "kdeglobals") return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(send, SETTLE_MS);
    });
    watcher.on("error", () => watcher?.close());
  } catch {
    return;
  }
  const stop = () => {
    if (timer) clearTimeout(timer);
    watcher?.close();
  };
  win.on("closed", stop);
  app.on("before-quit", stop);
}
