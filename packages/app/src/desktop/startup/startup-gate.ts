import { useLayoutEffect } from "react";
import { getDesktopHost } from "@/desktop/host";

export interface StartupGateDeps {
  /** Runs the callback once the next frame has been produced, or shortly after if none comes. */
  afterPaint(callback: () => void): void;
  /** How long nothing may hold the window before it counts as ready. */
  quietMs: number;
  setTimer(callback: () => void, ms: number): unknown;
  reportReady(): void;
}

export interface StartupGate {
  /** Keeps the desktop window hidden until the returned release is called. */
  hold(): () => void;
  /** Called once the app tree has mounted, so an empty first render is not taken as ready. */
  arm(): void;
  readonly reported: boolean;
}

/**
 * The desktop window stays hidden behind the splash until the first real screen has
 * rendered: every loading state holds the gate while it is on screen, and once nothing has
 * held it across two frames and a short quiet spell the app tells the main process.
 * Redirects swap one held screen for another within a frame, so they never open the gate.
 */
export function createStartupGate(deps: StartupGateDeps): StartupGate {
  const holds = new Set<symbol>();
  let armed = false;
  let reported = false;
  let version = 0;

  const check = () => {
    if (!armed || reported || holds.size > 0) return;
    const seen = version;
    const stillQuiet = () => !reported && holds.size === 0 && version === seen;
    deps.afterPaint(() => {
      if (!stillQuiet()) return;
      deps.afterPaint(() => {
        if (!stillQuiet()) return;
        deps.setTimer(() => {
          if (!stillQuiet()) return;
          reported = true;
          deps.reportReady();
        }, deps.quietMs);
      });
    });
  };

  return {
    hold() {
      const token = Symbol("startup-hold");
      holds.add(token);
      version += 1;
      return () => {
        if (!holds.delete(token)) return;
        version += 1;
        check();
      };
    },
    arm() {
      if (armed) return;
      armed = true;
      check();
    },
    get reported() {
      return reported;
    },
  };
}

const PAINT_FALLBACK_MS = 50;

// A hidden window may get no frames at all on Linux, so a timer stands in for the frame.
function afterPaint(callback: () => void): void {
  let done = false;
  const run = () => {
    if (done) return;
    done = true;
    clearTimeout(fallback);
    callback();
  };
  const fallback = setTimeout(run, PAINT_FALLBACK_MS);
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
}

export const startupGate = createStartupGate({
  afterPaint,
  quietMs: 50,
  setTimer: (callback, ms) => setTimeout(callback, ms),
  reportReady: () => getDesktopHost()?.startup?.ready?.(),
});

/** Holds the desktop window hidden while `active`; a loading state calls it with true. */
export function useStartupHold(active: boolean): void {
  useLayoutEffect(() => {
    if (!active) return undefined;
    return startupGate.hold();
  }, [active]);
}

/** Holds the window for a screen that renders nothing but a redirect. */
export function StartupHold(): null {
  useStartupHold(true);
  return null;
}
