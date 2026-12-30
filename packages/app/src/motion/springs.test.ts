import { describe, expect, it } from "vitest";
import { pillFrames, springAt, springCurve, SPRINGS, type Spring } from "./springs";

describe("springCurve", () => {
  it.each(Object.entries(SPRINGS))("%s starts at rest and ends settled", (_, spring) => {
    const { samples, duration, easing } = springCurve(spring as Spring);
    expect(samples).toHaveLength(49);
    expect(samples[0]).toBe(0);
    expect(samples.at(-1)).toBe(1);
    expect(duration).toBeGreaterThanOrEqual(spring[0] * 1000);
    expect(duration).toBeLessThan(1000);
    expect(easing).toMatch(/^linear\(0,.*,1\)$/);
  });

  it("overshoots only when it is underdamped", () => {
    expect(Math.max(...springCurve([0.4, 0.8]).samples)).toBeGreaterThan(1);
    expect(Math.max(...springCurve([0.22, 1]).samples)).toBeLessThanOrEqual(1);
  });

  it("is still for good once the curve ends", () => {
    const { duration } = springCurve(SPRINGS.item);
    for (const later of [0, 0.05, 0.1, 0.3]) {
      expect(Math.abs(1 - springAt(SPRINGS.item, duration / 1000 + later))).toBeLessThan(0.005);
    }
  });
});

describe("pillFrames", () => {
  it.each([
    ["forward", { start: 0, end: 100 }, { start: 204, end: 304 }],
    ["back", { start: 204, end: 304 }, { start: 0, end: 60 }],
  ])("stretches while it goes %s, then fits its place", (_, from, to) => {
    const { spans } = pillFrames(from, to);
    expect(spans[0]).toEqual(from);
    expect(spans.at(-1)).toEqual(to);
    const longest = Math.max(...spans.map((span) => span.end - span.start));
    expect(longest).toBeGreaterThan(from.end - from.start + 20);
  });

  it("never folds to nothing between small places", () => {
    const { spans } = pillFrames({ start: 0, end: 10 }, { start: 400, end: 402 });
    expect(Math.min(...spans.map((span) => span.end - span.start))).toBeGreaterThanOrEqual(8);
  });
});
