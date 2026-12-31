import { BrowserWindow, ipcMain } from "electron";
import log from "electron-log/main";
import { LeavingService, type LeaveAction } from "./leaving.js";

let service: LeavingService | null = null;
let answerFromWindow: ((isAsking: boolean) => void) | null = null;

/** The window says at once whether it has something to ask. One that has is brought forward. */
async function askWindow(action: LeaveAction): Promise<boolean> {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  if (!win || win.isDestroyed()) return false;
  const isAsking = await new Promise<boolean>((resolve) => {
    answerFromWindow = resolve;
    win.webContents.send("ganger:event:leaving", { action });
  });
  if (isAsking) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
  return isAsking;
}

export function registerLeaving(): void {
  if (process.platform !== "linux") return;
  ipcMain.handle("ganger:leaving:answer", (_event, isAsking: unknown) => {
    answerFromWindow?.(isAsking === true);
    answerFromWindow = null;
  });
  ipcMain.handle("ganger:leaving:finish", async () => service?.finish());
  ipcMain.handle("ganger:leaving:cancel", () => service?.cancel());
  LeavingService.open(askWindow)
    .then((opened) => {
      service = opened;
      return undefined;
    })
    .catch((error: unknown) => log.info("[leaving] no session bus to answer on", error));
}
