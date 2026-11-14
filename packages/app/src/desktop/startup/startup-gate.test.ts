import { describe, expect, it, vi } from "vitest";

vi.mock("@/desktop/host", () => ({ getDesktopHost: () => null }));

import { createStartupGate } from "./startup-gate";

function harness() {
  const frames: Array<() => void> = [];
  const timers: Array<() => void> = [];
  let readyCount = 0;
  const gate = createStartupGate({
    afterPaint: (callback) => frames.push(callback),
    quietMs: 50,
    setTimer: (callback) => timers.push(callback),
    reportReady: () => {
      readyCount += 1;
    },
  });
  const settle = () => {
    for (let step = 0; step < 10; step += 1) {
      const next = frames.shift() ?? timers.shift();
      if (!next) return;
      next();
    }
  };
  return {
    gate,
    settle,
    frames,
    get readyCount() {
      return readyCount;
    },
  };
}

describe("startup gate", () => {
  it("reports ready once nothing holds the window across two frames and a quiet spell", () => {
    const h = harness();
    const release = h.gate.hold();
    h.gate.arm();
    h.settle();
    expect(h.readyCount).toBe(0);
    release();
    h.settle();
    expect(h.readyCount).toBe(1);
    expect(h.gate.reported).toBe(true);
  });

  it("stays shut while any loading state is still on screen", () => {
    const h = harness();
    const splash = h.gate.hold();
    const board = h.gate.hold();
    h.gate.arm();
    splash();
    h.settle();
    expect(h.readyCount).toBe(0);
    board();
    h.settle();
    expect(h.readyCount).toBe(1);
  });

  it("does not open for the gap of a redirect from one loading screen to the next", () => {
    const h = harness();
    const index = h.gate.hold();
    h.gate.arm();
    index();
    // The next screen mounts before the first frame after the redirect.
    const board = h.gate.hold();
    h.settle();
    expect(h.readyCount).toBe(0);
    board();
    h.settle();
    expect(h.readyCount).toBe(1);
  });

  it("waits to be armed so an empty first render is not taken as ready", () => {
    const h = harness();
    h.gate.hold()();
    h.settle();
    expect(h.readyCount).toBe(0);
    h.gate.arm();
    h.settle();
    expect(h.readyCount).toBe(1);
  });

  it("reports once and ignores holds afterwards", () => {
    const h = harness();
    h.gate.arm();
    h.settle();
    h.gate.hold()();
    h.settle();
    expect(h.readyCount).toBe(1);
  });

  it("treats a release twice as one release", () => {
    const h = harness();
    const first = h.gate.hold();
    h.gate.hold();
    h.gate.arm();
    first();
    first();
    h.settle();
    expect(h.readyCount).toBe(0);
  });
});
