import {
  selectSplashStatus,
  splashStatusText,
  type SplashFailure,
  type SplashStartupState,
} from "./splash-status.js";
import type { SplashLocale, SplashStrings } from "./splash-strings.js";

/** Like every Wild OS app: a start quicker than a third of a second shows no splash at all. */
export const SPLASH_SHOW_DELAY_MS = 333;
export const SPLASH_FADE_MS = 200;
/** A connection that answers within this long is a normal start, not worth mentioning. */
export const CONNECTION_CHECK_GRACE_MS = 1_000;
/**
 * Long enough for a cold start on a slow laptop with a daemon that has to start and migrate,
 * short enough that a stuck start says so instead of gliding forever.
 */
export const STARTUP_TIMEOUT_MS = 45_000;

export interface SplashContent {
  locale: SplashLocale;
  status: string;
  failed: boolean;
  noteStart: string;
  noteEnd: string;
  close: string;
  showDetails: string;
}

export interface SplashView {
  update(content: SplashContent): void;
  /** Resolves once the card has faded out; instant when the duration is zero. */
  fadeOut(durationMs: number): Promise<void>;
  destroy(): void;
}

type TimerHandle = unknown;

export interface StartupSplashDeps {
  /** Milliseconds since the process started. */
  now(): number;
  setTimer(callback: () => void, ms: number): TimerHandle;
  clearTimer(handle: TimerHandle): void;
  createSplash(content: SplashContent): SplashView;
  /** The desktop shows the app's icon until the window opens, so only a failure needs a splash. */
  desktopShowsOpening(): boolean;
  /** Reveals the main window; `behindSplash` keeps the splash above it for the fade. */
  showMain(input: { behindSplash: boolean }): void;
  focusMain(): void;
  reducedMotion(): boolean;
  strings(): { locale: SplashLocale; strings: SplashStrings };
  quit(): void;
  mark(event: string, details?: Record<string, unknown>): void;
}

export interface StartupReport {
  checkingAgents?: boolean;
  runningJobs?: number;
  failure?: "service" | null;
}

export type StartupSplashPhase = "waiting" | "splash" | "fading" | "done";

export interface StartupSplashController {
  start(input: { projectName: string | null }): void;
  report(report: StartupReport): void;
  fail(failure: SplashFailure): void;
  ready(): void;
  showDetails(): void;
  close(): void;
  /** Re-renders the splash after a language change. */
  refresh(): void;
  readonly phase: StartupSplashPhase;
  readonly content: SplashContent;
}

export function createStartupSplashController(deps: StartupSplashDeps): StartupSplashController {
  let phase: StartupSplashPhase = "waiting";
  let view: SplashView | null = null;
  let showTimer: TimerHandle | null = null;
  let timeoutTimer: TimerHandle | null = null;
  let checkingTimer: TimerHandle | null = null;
  let connectionUnderTest = false;
  const state: SplashStartupState = {
    projectName: null,
    runningJobs: 0,
    checkingAgents: false,
    failure: null,
  };

  const clear = (handle: TimerHandle | null): null => {
    if (handle !== null) deps.clearTimer(handle);
    return null;
  };

  const buildContent = (): SplashContent => {
    const { locale, strings } = deps.strings();
    return {
      locale,
      status: splashStatusText(selectSplashStatus(state), strings, locale),
      failed: state.failure !== null,
      noteStart: strings.noteStart,
      noteEnd: strings.noteEnd,
      close: strings.close,
      showDetails: strings.showDetails,
    };
  };

  const render = () => {
    if (view && phase === "splash") view.update(buildContent());
  };

  const showSplash = (reason: "slow" | "failed") => {
    showTimer = clear(showTimer);
    if (view || phase !== "waiting") return;
    view = deps.createSplash(buildContent());
    phase = "splash";
    deps.mark("splash shown", { reason });
  };

  const stopTimers = () => {
    showTimer = clear(showTimer);
    timeoutTimer = clear(timeoutTimer);
    checkingTimer = clear(checkingTimer);
  };

  const controller: StartupSplashController = {
    get phase() {
      return phase;
    },
    get content() {
      return buildContent();
    },
    start(input) {
      state.projectName = input.projectName;
      const elapsed = deps.now();
      if (!deps.desktopShowsOpening()) {
        showTimer = deps.setTimer(
          () => {
            showTimer = null;
            showSplash("slow");
          },
          Math.max(0, SPLASH_SHOW_DELAY_MS - elapsed),
        );
      }
      timeoutTimer = deps.setTimer(
        () => {
          timeoutTimer = null;
          controller.fail("timeout");
        },
        Math.max(0, STARTUP_TIMEOUT_MS - elapsed),
      );
    },
    report(report) {
      if (phase === "done" || phase === "fading") return;
      if (report.runningJobs !== undefined) {
        state.runningJobs = Math.max(0, Math.floor(report.runningJobs));
      }
      if (report.checkingAgents !== undefined && report.checkingAgents !== connectionUnderTest) {
        connectionUnderTest = report.checkingAgents;
        checkingTimer = clear(checkingTimer);
        state.checkingAgents = false;
        if (connectionUnderTest) {
          checkingTimer = deps.setTimer(() => {
            checkingTimer = null;
            state.checkingAgents = true;
            render();
          }, CONNECTION_CHECK_GRACE_MS);
        }
      }
      if (report.failure === "service") {
        if (state.failure !== "service") controller.fail("service");
        return;
      }
      if (report.failure === null && state.failure === "service") {
        // The service came up after all, so carry on loading under a fresh time limit.
        state.failure = null;
        timeoutTimer = clear(timeoutTimer);
        timeoutTimer = deps.setTimer(() => {
          timeoutTimer = null;
          controller.fail("timeout");
        }, STARTUP_TIMEOUT_MS);
      }
      render();
    },
    fail(failure) {
      if (phase === "done" || phase === "fading") return;
      state.failure = failure;
      stopTimers();
      deps.mark("startup failed", { failure });
      if (!view) showSplash("failed");
      render();
    },
    ready() {
      if (phase === "done" || phase === "fading") return;
      stopTimers();
      if (!view) {
        phase = "done";
        deps.mark("splash skipped");
        deps.showMain({ behindSplash: false });
        deps.mark("window ready");
        return;
      }
      phase = "fading";
      deps.showMain({ behindSplash: true });
      deps.mark("window ready");
      const splash = view;
      view = null;
      void splash
        .fadeOut(deps.reducedMotion() ? 0 : SPLASH_FADE_MS)
        .catch(() => undefined)
        .then(() => {
          splash.destroy();
          phase = "done";
          deps.focusMain();
          return undefined;
        });
    },
    showDetails() {
      if (phase === "done" || phase === "fading") return;
      stopTimers();
      phase = "done";
      view?.destroy();
      view = null;
      deps.showMain({ behindSplash: false });
      deps.focusMain();
      deps.mark("window shown for details");
    },
    close() {
      stopTimers();
      view?.destroy();
      view = null;
      phase = "done";
      deps.quit();
    },
    refresh() {
      render();
    },
  };
  return controller;
}
