import { describe, expect, it } from "vitest";
import { SPLASH_STRINGS } from "./splash-strings.js";
import {
  CONNECTION_CHECK_GRACE_MS,
  createStartupSplashController,
  SPLASH_FADE_MS,
  SPLASH_SHOW_DELAY_MS,
  STARTUP_TIMEOUT_MS,
  type SplashContent,
} from "./startup-splash-controller.js";

function harness(
  options: { startedAt?: number; reducedMotion?: boolean; desktopOpens?: boolean } = {},
) {
  let clock = options.startedAt ?? 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; callback: () => void }>();
  const events: string[] = [];
  const updates: SplashContent[] = [];
  const fades: number[] = [];
  let created: SplashContent | null = null;
  let destroyed = 0;
  let resolveFade: () => void = () => {};

  const controller = createStartupSplashController({
    now: () => clock,
    setTimer: (callback, ms) => {
      const id = nextId++;
      timers.set(id, { at: clock + ms, callback });
      return id;
    },
    clearTimer: (handle) => {
      timers.delete(handle as number);
    },
    createSplash: (content) => {
      created = content;
      events.push("splash created");
      return {
        update: (next) => updates.push(next),
        fadeOut: (ms) => {
          fades.push(ms);
          return new Promise<void>((resolve) => {
            resolveFade = resolve;
          });
        },
        destroy: () => {
          destroyed += 1;
        },
      };
    },
    desktopShowsOpening: () => options.desktopOpens ?? false,
    showMain: ({ behindSplash }) => events.push(behindSplash ? "main behind" : "main"),
    focusMain: () => events.push("focus"),
    reducedMotion: () => options.reducedMotion ?? false,
    strings: () => ({ locale: "en", strings: SPLASH_STRINGS.en }),
    quit: () => events.push("quit"),
    mark: (event) => events.push(`mark ${event}`),
  });

  const advance = (ms: number) => {
    const target = clock + ms;
    for (;;) {
      const due = [...timers.entries()]
        .filter(([, timer]) => timer.at <= target)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      clock = due[1].at;
      due[1].callback();
    }
    clock = target;
  };

  return {
    controller,
    advance,
    events,
    updates,
    fades,
    get created() {
      return created;
    },
    get destroyed() {
      return destroyed;
    },
    finishFade: async () => {
      resolveFade();
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
  };
}

describe("the 333 ms decision", () => {
  it("shows no splash when Ganger is ready within a third of a second", () => {
    const h = harness();
    h.controller.start({ projectName: null });
    h.advance(SPLASH_SHOW_DELAY_MS - 1);
    h.controller.ready();
    h.advance(1_000);
    expect(h.created).toBeNull();
    expect(h.events).toEqual(["mark splash skipped", "main", "mark window ready"]);
  });

  it("shows the splash once start-up passes a third of a second", () => {
    const h = harness();
    h.controller.start({ projectName: null });
    h.advance(SPLASH_SHOW_DELAY_MS);
    expect(h.created?.status).toBe("Opening your board");
    expect(h.controller.phase).toBe("splash");
  });

  it("counts the time the process already spent before the first window", () => {
    const h = harness({ startedAt: 300 });
    h.controller.start({ projectName: null });
    h.advance(SPLASH_SHOW_DELAY_MS - 300);
    expect(h.created).not.toBeNull();
  });

  it("fades the splash into the window, which stays behind it until the fade ends", async () => {
    const h = harness();
    h.controller.start({ projectName: null });
    h.advance(500);
    h.controller.ready();
    expect(h.events.slice(-2)).toEqual(["main behind", "mark window ready"]);
    expect(h.fades).toEqual([SPLASH_FADE_MS]);
    expect(h.destroyed).toBe(0);
    await h.finishFade();
    expect(h.destroyed).toBe(1);
    expect(h.events.at(-1)).toBe("focus");
    expect(h.controller.phase).toBe("done");
  });
});

describe("when the desktop shows the app opening", () => {
  it("never shows a splash for a slow start", () => {
    const h = harness({ desktopOpens: true });
    h.controller.start({ projectName: null });
    h.advance(STARTUP_TIMEOUT_MS - 1);
    expect(h.created).toBeNull();
    h.controller.ready();
    expect(h.events).toEqual(["mark splash skipped", "main", "mark window ready"]);
  });

  it("still says so when Ganger cannot start", () => {
    const h = harness({ desktopOpens: true });
    h.controller.start({ projectName: null });
    h.controller.fail("service");
    expect(h.created?.failed).toBe(true);
    expect(h.controller.phase).toBe("splash");
  });
});

describe("status selection", () => {
  it("names the project when Ganger was opened from a folder", () => {
    const h = harness();
    h.controller.start({ projectName: "booking-app" });
    h.advance(SPLASH_SHOW_DELAY_MS);
    expect(h.created?.status).toBe("Opening booking-app");
  });

  it("counts the jobs still running when Ganger reopens", () => {
    const h = harness();
    h.controller.start({ projectName: null });
    h.advance(SPLASH_SHOW_DELAY_MS);
    h.controller.report({ runningJobs: 3 });
    expect(h.updates.at(-1)?.status).toBe("Picking up 3 running jobs");
    h.controller.report({ runningJobs: 1 });
    expect(h.updates.at(-1)?.status).toBe("Picking up 1 running job");
  });

  it("only mentions checking agents when a connection needs more than a moment", () => {
    const h = harness();
    h.controller.start({ projectName: null });
    h.advance(SPLASH_SHOW_DELAY_MS);
    h.controller.report({ checkingAgents: true });
    expect(h.updates.at(-1)?.status).toBe("Opening your board");
    h.advance(CONNECTION_CHECK_GRACE_MS);
    expect(h.updates.at(-1)?.status).toBe("Checking your agents");
    h.controller.report({ checkingAgents: false });
    expect(h.updates.at(-1)?.status).toBe("Opening your board");
  });

  it("does not restart the grace while the same check is still running", () => {
    const h = harness();
    h.controller.start({ projectName: null });
    h.advance(SPLASH_SHOW_DELAY_MS);
    h.controller.report({ checkingAgents: true });
    h.advance(CONNECTION_CHECK_GRACE_MS / 2);
    h.controller.report({ checkingAgents: true, runningJobs: 0 });
    h.advance(CONNECTION_CHECK_GRACE_MS / 2);
    expect(h.updates.at(-1)?.status).toBe("Checking your agents");
  });
});

describe("failure", () => {
  it("says what went wrong, offers Close and stops waiting", () => {
    const h = harness();
    h.controller.start({ projectName: null });
    h.advance(SPLASH_SHOW_DELAY_MS);
    h.controller.report({ failure: "service" });
    const last = h.updates.at(-1);
    expect(last?.failed).toBe(true);
    expect(last?.status).toBe("Ganger could not start the service that runs your agents.");
    expect(last?.close).toBe("Close");
  });

  it("shows the failure straight away even before a third of a second", () => {
    const h = harness();
    h.controller.start({ projectName: null });
    h.advance(50);
    h.controller.fail("window");
    expect(h.created?.failed).toBe(true);
    expect(h.created?.status).toBe("Ganger could not load its window.");
  });

  it("turns a start that never finishes into a failure instead of gliding forever", () => {
    const h = harness();
    h.controller.start({ projectName: null });
    h.advance(STARTUP_TIMEOUT_MS);
    expect(h.updates.at(-1)?.status).toBe("Ganger is taking too long to open.");
    expect(h.updates.at(-1)?.failed).toBe(true);
  });

  it("Show details reveals the window with its logs and closes the splash", () => {
    const h = harness();
    h.controller.start({ projectName: null });
    h.advance(SPLASH_SHOW_DELAY_MS);
    h.controller.fail("service");
    h.controller.showDetails();
    expect(h.destroyed).toBe(1);
    expect(h.events).toContain("main");
    expect(h.controller.phase).toBe("done");
  });

  it("Close quits Ganger", () => {
    const h = harness();
    h.controller.start({ projectName: null });
    h.controller.fail("timeout");
    h.controller.close();
    expect(h.events.at(-1)).toBe("quit");
  });

  it("carries on when the service recovers after a retry", () => {
    const h = harness();
    h.controller.start({ projectName: null });
    h.advance(SPLASH_SHOW_DELAY_MS);
    h.controller.report({ failure: "service" });
    h.controller.report({ failure: null });
    expect(h.updates.at(-1)).toMatchObject({ failed: false, status: "Opening your board" });
  });
});

describe("reduced motion", () => {
  it("makes the fade instant", async () => {
    const h = harness({ reducedMotion: true });
    h.controller.start({ projectName: null });
    h.advance(SPLASH_SHOW_DELAY_MS);
    h.controller.ready();
    expect(h.fades).toEqual([0]);
    await h.finishFade();
    expect(h.destroyed).toBe(1);
  });
});
