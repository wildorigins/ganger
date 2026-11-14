import { contextBridge, ipcRenderer } from "electron";

// Sandboxed like the main preload: it may load nothing but "electron" at runtime.
contextBridge.exposeInMainWorld("gangerSplash", {
  onUpdate: (handler: (update: unknown) => void) => {
    ipcRenderer.on("ganger:splash:update", (_event, update: unknown) => handler(update));
  },
  close: () => ipcRenderer.send("ganger:splash:action", "close"),
  showDetails: () => ipcRenderer.send("ganger:splash:action", "show-details"),
});
