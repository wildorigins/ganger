// The wheel Wild OS shows while an app opens, from drawRing in openingscene.cpp: two arcs on a
// ring, turning at 3.3 rad/s with a sway of 0.6 rad and a sweep of 0.9 +/- 0.35 rad at 2.1 rad/s.
export const WHEEL_BOX = 24;
export const WHEEL_RADIUS = 10;
export const WHEEL_PEN = 2.4;
export const WHEEL_TRACK_OPACITY = 0.2;

export const TICK_PATH = "M7.3 12.4 10.6 15.6 16.7 8.8";
export const CROSS_PATH = "M8.4 8.4 15.6 15.6 M15.6 8.4 8.4 15.6";

export type EndMark = "tick" | "cross";

/** The characters a terminal turns in place of the wheel, and the star by its status line. */
export const TERMINAL_FRAMES = {
  wheel: { characters: "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏", every: 80 },
  star: { characters: "·✢✳✶✻✽✻✶✳✢", every: 120 },
} as const;

const TURN_MS = 1904;
const SWAY_MS = 2992;
export const RESTING_SWEEP = 51.6;

/** Where the wheel is at a moment, in degrees. With less motion it only turns. */
export function wheelAt(ms: number, reduced: boolean): { turn: number; sweep: number } {
  "worklet";
  const turn = ((ms % TURN_MS) / TURN_MS) * 360;
  if (reduced) return { turn, sweep: RESTING_SWEEP };
  const wave = ((ms % SWAY_MS) / SWAY_MS) * 2 * Math.PI;
  return { turn: turn + 34.4 * Math.sin(wave), sweep: RESTING_SWEEP + 20 * Math.sin(wave + 1.2) };
}
