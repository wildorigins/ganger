interface ReadyToShowWindow {
  once(event: "ready-to-show", listener: () => void): unknown;
  webContents: {
    once(event: "did-finish-load", listener: () => void): unknown;
  };
  show(): void;
  isDestroyed(): boolean;
}

export function showWindowWhenReady(
  win: ReadyToShowWindow,
  options: { showOnLoad: boolean },
): void {
  let shown = false;
  const show = () => {
    if (shown || win.isDestroyed()) return;
    shown = true;
    win.show();
  };

  win.once("ready-to-show", show);
  // On Linux a hidden window can wait for compositor frames until it is shown.
  // Loading the document is sufficient to reveal it without depending on a frame.
  if (options.showOnLoad) win.webContents.once("did-finish-load", show);
}

interface RendererReadyWindow {
  webContents: {
    once(event: "did-finish-load", listener: () => void): unknown;
  };
  show(): void;
  isDestroyed(): boolean;
}

type TimerHandle = unknown;

/**
 * Shows a window once its app says the first real screen has rendered, so it never opens
 * on an empty loading state. A page that never says so is shown a while after it loads.
 */
export function showWindowWhenRendererReady(
  win: RendererReadyWindow,
  options: {
    whenRendererReady: (onReady: () => void) => void;
    fallbackAfterLoadMs: number;
    setTimer?: (callback: () => void, ms: number) => TimerHandle;
    clearTimer?: (handle: TimerHandle) => void;
  },
): void {
  const setTimer = options.setTimer ?? ((callback, ms) => setTimeout(callback, ms));
  const clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle as NodeJS.Timeout));
  let shown = false;
  let fallback: TimerHandle | null = null;
  const show = () => {
    if (fallback !== null) clearTimer(fallback);
    fallback = null;
    if (shown || win.isDestroyed()) return;
    shown = true;
    win.show();
  };
  options.whenRendererReady(show);
  win.webContents.once("did-finish-load", () => {
    if (!shown) fallback = setTimer(show, options.fallbackAfterLoadMs);
  });
}
