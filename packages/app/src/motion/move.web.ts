import { isMotionReduced } from "./reduced-motion";
import { springCurve, type Spring, type Timing } from "./springs";

function isSpring(timing: Spring | Timing): timing is Spring {
  return Array.isArray(timing);
}

/**
 * Plays frames on an element, then lets go of it so its own styles hold again. Nothing moves when
 * the person asked for less motion or the element is not on screen.
 */
export function move(
  element: unknown,
  frames: Keyframe[] | PropertyIndexedKeyframes,
  timing: Spring | Timing,
): Animation | null {
  if (!(element instanceof Element) || isMotionReduced() || !element.checkVisibility()) return null;
  const { duration, easing } = isSpring(timing) ? springCurve(timing) : timing;
  const animation = element.animate(frames, { duration, easing, fill: "both" });
  animation.finished.then(
    () => animation.cancel(),
    () => undefined,
  );
  return animation;
}
