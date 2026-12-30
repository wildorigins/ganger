import type { Spring, Timing } from "./springs";

/** Moves an element on the web. The phone apps change state without it. */
export function move(
  _element: unknown,
  _frames: Keyframe[] | PropertyIndexedKeyframes,
  _timing: Spring | Timing,
): Animation | null {
  return null;
}
