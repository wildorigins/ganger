import { readFileSync } from "node:fs";
import path from "node:path";
import {
  app,
  BrowserWindow,
  ipcMain,
  nativeTheme,
  screen,
  systemPreferences,
  type IpcMainEvent,
} from "electron";
import { buildSplashHtml, SPLASH_HEIGHT, SPLASH_WIDTH, type SplashTheme } from "./splash-page.js";
import { desktopShowsOpening, isRunningOnWildOs, prefersReducedMotion } from "./splash-platform.js";
import { projectNameFromPath } from "./splash-status.js";
import { resolveSplashLocale, SPLASH_STRINGS, type SplashLanguage } from "./splash-strings.js";
import {
  createStartupSplashController,
  type SplashContent,
  type SplashView,
  type StartupSplashController,
} from "./startup-splash-controller.js";

export interface DesktopStartupSplashInput {
  mainWindow: BrowserWindow;
  /** Shows the main window, maximised if it was last time. */
  revealMainWindow(input: { inactive: boolean }): void;
  title: string;
  iconPath: string | null;
  fontPaths: string[];
  projectPath: string | null;
  loadLanguage(): SplashLanguage | null;
  mark(event: string, details?: Record<string, unknown>): void;
  /** Linux may not paint a hidden window, so it is shown once its page has loaded. */
  showOnLoad: boolean;
}

function readFontDataUrl(fontPaths: string[]): string | null {
  for (const candidate of fontPaths) {
    try {
      return `data:font/ttf;base64,${readFileSync(candidate).toString("base64")}`;
    } catch {
      continue;
    }
  }
  return null;
}

function systemTheme(): SplashTheme {
  return nativeTheme.shouldUseDarkColors ? "dark" : "light";
}

function readSystemReducedMotion(): boolean {
  try {
    return systemPreferences.getAnimationSettings().prefersReducedMotion;
  } catch {
    return false;
  }
}

function centredBounds(mainWindow: BrowserWindow): Electron.Rectangle {
  const display = mainWindow.isDestroyed()
    ? screen.getPrimaryDisplay()
    : screen.getDisplayMatching(mainWindow.getBounds());
  const area = display.workArea;
  return {
    x: Math.round(area.x + (area.width - SPLASH_WIDTH) / 2),
    y: Math.round(area.y + (area.height - SPLASH_HEIGHT) / 2),
    width: SPLASH_WIDTH,
    height: SPLASH_HEIGHT,
  };
}

export function startDesktopStartupSplash(
  input: DesktopStartupSplashInput,
): StartupSplashController {
  const reducedMotion = prefersReducedMotion({
    systemPrefersReducedMotion: readSystemReducedMotion(),
  });

  const createSplash = (content: SplashContent): SplashView => {
    const win = new BrowserWindow({
      ...centredBounds(input.mainWindow),
      title: input.title,
      ...(input.iconPath ? { icon: input.iconPath } : {}),
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: "#00000000",
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      alwaysOnTop: true,
      hasShadow: false,
      autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(__dirname, "splash-preload.js"),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        spellcheck: false,
        devTools: !app.isPackaged,
      },
    });
    let loaded = false;
    let destroyedByUs = false;
    let pending: Record<string, unknown> | null = null;

    const send = (update: Record<string, unknown>) => {
      if (win.isDestroyed()) return;
      if (!loaded) {
        pending = { ...pending, ...update };
        return;
      }
      win.webContents.send("ganger:splash:update", update);
    };

    let shown = false;
    const show = () => {
      if (shown || win.isDestroyed()) return;
      shown = true;
      win.show();
      input.mark("splash on screen");
    };
    win.once("ready-to-show", show);
    win.webContents.once("did-finish-load", () => {
      loaded = true;
      if (pending) {
        win.webContents.send("ganger:splash:update", pending);
        pending = null;
      }
      if (input.showOnLoad) show();
    });

    const onAction = (event: IpcMainEvent, action: unknown) => {
      if (win.isDestroyed() || event.sender !== win.webContents) return;
      if (action === "close") controller.close();
      if (action === "show-details") controller.showDetails();
    };
    ipcMain.on("ganger:splash:action", onAction);
    const onThemeUpdated = () => send({ theme: systemTheme() });
    nativeTheme.on("updated", onThemeUpdated);
    win.on("closed", () => {
      ipcMain.removeListener("ganger:splash:action", onAction);
      nativeTheme.removeListener("updated", onThemeUpdated);
      // Closing the splash from the window manager while Ganger opens means "never mind".
      if (!destroyedByUs) controller.close();
    });

    const html = buildSplashHtml({
      theme: systemTheme(),
      reducedMotion,
      onWildOs: isRunningOnWildOs(),
      content,
      fontUrl: readFontDataUrl(input.fontPaths),
    });
    void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);

    return {
      update: (next) => send({ content: next }),
      fadeOut: (durationMs) => {
        if (durationMs <= 0 || !shown) return Promise.resolve();
        send({ fadeMs: durationMs });
        // One extra frame so the last step of the fade reaches the screen.
        return new Promise((resolve) => setTimeout(resolve, durationMs + 16));
      },
      destroy: () => {
        destroyedByUs = true;
        if (!win.isDestroyed()) win.destroy();
      },
    };
  };

  const controller = createStartupSplashController({
    now: () => performance.now(),
    setTimer: (callback, ms) => setTimeout(callback, ms),
    clearTimer: (handle) => clearTimeout(handle as NodeJS.Timeout),
    createSplash,
    desktopShowsOpening,
    showMain: ({ behindSplash }) => {
      if (input.mainWindow.isDestroyed()) return;
      input.revealMainWindow({ inactive: behindSplash });
    },
    focusMain: () => {
      if (input.mainWindow.isDestroyed()) return;
      input.mainWindow.show();
      input.mainWindow.focus();
    },
    reducedMotion: () => reducedMotion,
    strings: () => {
      const locale = resolveSplashLocale(input.loadLanguage(), app.getPreferredSystemLanguages());
      return { locale, strings: SPLASH_STRINGS[locale] };
    },
    quit: () => app.quit(),
    mark: input.mark,
  });

  const contents = input.mainWindow.webContents;
  contents.on("did-fail-load", (_event, errorCode, _description, _url, isMainFrame) => {
    // -3 is an aborted load, which a redirect or a reload also produces.
    if (isMainFrame && errorCode !== -3) controller.fail("window");
  });
  contents.on("render-process-gone", () => controller.fail("window"));

  controller.start({ projectName: projectNameFromPath(input.projectPath) });
  return controller;
}
