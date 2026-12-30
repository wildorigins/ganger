/** `[response, damping]`, as Wild OS names them in qml/Style.qml. */
export type Spring = readonly [response: number, damping: number];

export const SPRINGS = {
  /** A message, a card or a mark arriving. */
  item: [0.4, 0.8],
  /** Neighbours making room. */
  fold: [0.32, 0.95],
  /** The chat gliding up under a new row. */
  step: [0.22, 1],
  open: [0.28, 1],
  close: [0.2, 1],
  arrow: [0.3, 0.8],
  /** The two ends of a sliding highlight. The front one arrives first, so it stretches. */
  lead: [0.2, 0.85],
  trail: [0.34, 0.85],
  page: [0.34, 0.88],
  switchSlide: [0.3, 0.72],
  switchKnob: [0.2, 1],
  switchStretch: [0.22, 0.8],
  dialog: [0.36, 0.8],
  dialogAway: [0.26, 1],
} as const satisfies Record<string, Spring>;

export interface Timing {
  /** Milliseconds. */
  duration: number;
  easing: string;
}

/** Things arriving. */
export const ARRIVE: Timing = { duration: 167, easing: "cubic-bezier(0,0,0,1)" };
/** Things leaving. */
export const LEAVE: Timing = { duration: 167, easing: "cubic-bezier(1,0,1,1)" };
export const QUICK: Timing = { duration: 83, easing: "linear" };
export const MENU_OPEN: Timing = { duration: 250, easing: "cubic-bezier(0,0,0,1)" };
export const MENU_CLOSE: Timing = { duration: 83, easing: "cubic-bezier(1,0,1,1)" };
export const TIP_OPEN: Timing = { duration: 167, easing: "cubic-bezier(0,0,0,1)" };
export const SCRIM_IN: Timing = { duration: 167, easing: "cubic-bezier(.22,1,.3,1)" };
export const SCRIM_OUT: Timing = { duration: 167, easing: "cubic-bezier(.32,0,.67,0)" };
export const LOOK_CHANGE: Timing = { duration: 250, easing: "linear" };
export const RING_CLOSE: Timing = { duration: 200, easing: "cubic-bezier(.22,1,.3,1)" };
export const MARK_DRAW: Timing = { duration: 240, easing: "cubic-bezier(.22,1,.3,1)" };

/** How far a page travels in, and a small thing such as a toast. */
export const PAGE_TRAVEL = 26;
export const SMALL_TRAVEL = 8;

const SAMPLES = 48;
const SETTLED = 0.004;
const LONGEST_S = 4;

/** How far along the spring is after `seconds`, from 0 to about 1. */
export function springAt([response, damping]: Spring, seconds: number): number {
  const speed = (2 * Math.PI) / response;
  if (damping > 0.9999) return 1 - (1 + speed * seconds) * Math.exp(-speed * seconds);
  const wave = speed * Math.sqrt(1 - damping * damping);
  return (
    1 -
    Math.exp(-damping * speed * seconds) *
      (Math.cos(wave * seconds) + ((damping * speed) / wave) * Math.sin(wave * seconds))
  );
}

export interface SpringCurve extends Timing {
  samples: readonly number[];
}

/** The same spring for Reanimated, which takes stiffness and damping. */
export function springConfig([response, damping]: Spring) {
  const speed = (2 * Math.PI) / response;
  return { mass: 1, stiffness: speed * speed, damping: 2 * damping * speed };
}

const curves = new Map<string, SpringCurve>();

/** The spring as a CSS `linear()` easing that lasts until it has settled. */
export function springCurve(spring: Spring): SpringCurve {
  const key = spring.join("/");
  const known = curves.get(key);
  if (known) return known;
  let settle = spring[0];
  const isMoving = (at: number) =>
    [0, 0.02, 0.04, 0.06, 0.08].some((step) => Math.abs(1 - springAt(spring, at + step)) > SETTLED);
  while (settle < LONGEST_S && isMoving(settle)) settle += 0.02;
  const samples = Array.from({ length: SAMPLES + 1 }, (_, index) =>
    index === SAMPLES ? 1 : Number(springAt(spring, (settle * index) / SAMPLES).toFixed(4)),
  );
  const curve = { duration: settle * 1000, easing: `linear(${samples.join(",")})`, samples };
  curves.set(key, curve);
  return curve;
}

function sampleAt(curve: SpringCurve, milliseconds: number): number {
  const position = Math.min(SAMPLES, (milliseconds / curve.duration) * SAMPLES);
  const index = Math.floor(position);
  const from = curve.samples[index];
  return from + (curve.samples[Math.min(SAMPLES, index + 1)] - from) * (position - index);
}

export interface Span {
  start: number;
  end: number;
}

/** The highlight never gets shorter than this while its ends pass each other. */
const SHORTEST = 8;

/** A highlight travelling between two places: its front edge leads and its back edge trails. */
export function pillFrames(from: Span, to: Span): { duration: number; spans: Span[] } {
  const lead = springCurve(SPRINGS.lead);
  const trail = springCurve(SPRINGS.trail);
  const forward = to.start > from.start;
  const duration = trail.duration;
  const spans = Array.from({ length: SAMPLES + 1 }, (_, index) => {
    const at = (duration * index) / SAMPLES;
    const front = sampleAt(lead, at);
    const back = sampleAt(trail, at);
    const start = from.start + (to.start - from.start) * (forward ? back : front);
    const end = from.end + (to.end - from.end) * (forward ? front : back);
    return { start, end: Math.max(start + SHORTEST, end) };
  });
  return { duration, spans };
}
