import { useLayoutEffect, type RefObject } from "react";
import type { View } from "react-native";
import { isMotionReduced } from "./reduced-motion";
import type { SlidingHighlight } from "./slide";
import { pillFrames, type Span } from "./springs";

/** An item that lost the highlight longer ago than this is not where it comes from. */
const SAME_CHANGE_MS = 100;

const PAINTED = ["backgroundColor", "borderColor", "borderWidth", "borderStyle", "borderRadius"];
const UNPAINTED = { backgroundColor: "transparent", borderColor: "transparent" };

interface Group {
  left: { element: HTMLElement; at: number } | null;
  travelling: { ghost: HTMLElement; stop: () => void } | null;
}

const groups = new Map<string, Group>();

function groupNamed(name: string): Group {
  const known = groups.get(name);
  if (known) return known;
  const group: Group = { left: null, travelling: null };
  groups.set(name, group);
  return group;
}

function sharedParent(one: HTMLElement, other: HTMLElement): HTMLElement | null {
  let parent = one.parentElement;
  while (parent && !parent.contains(other)) parent = parent.parentElement;
  return parent;
}

/** Where an element sits in a parent, by its middle so that a pressed, smaller one reads the same. */
function boxIn(parent: HTMLElement, element: HTMLElement) {
  const outer = parent.getBoundingClientRect();
  const inner = element.getBoundingClientRect();
  const middleX = inner.left + inner.width / 2 - outer.left - parent.clientLeft + parent.scrollLeft;
  const middleY = inner.top + inner.height / 2 - outer.top - parent.clientTop + parent.scrollTop;
  const { offsetWidth: width, offsetHeight: height } = element;
  return { left: middleX - width / 2, top: middleY - height / 2, width, height };
}

function spanOf(box: ReturnType<typeof boxIn>, axis: "x" | "y"): Span {
  return axis === "x"
    ? { start: box.left, end: box.left + box.width }
    : { start: box.top, end: box.top + box.height };
}

/** Copies the highlight the element ends up with, past any colour it is still fading from. */
function paintedLike(element: HTMLElement): HTMLElement {
  const ghost = document.createElement("div");
  const { transition } = element.style;
  element.style.transition = "none";
  const style = getComputedStyle(element);
  for (const property of PAINTED) {
    Object.assign(ghost.style, { [property]: style[property as keyof CSSStyleDeclaration] });
  }
  element.style.transition = transition;
  Object.assign(ghost.style, {
    position: "absolute",
    boxSizing: "border-box",
    pointerEvents: "none",
    zIndex: "-1",
  });
  ghost.setAttribute("aria-hidden", "true");
  return ghost;
}

function slide(group: Group, from: HTMLElement, to: HTMLElement, axis: "x" | "y"): void {
  const parent = sharedParent(from, to);
  if (!parent || !to.checkVisibility() || !from.checkVisibility()) return;
  const start = spanOf(boxIn(parent, group.travelling?.ghost ?? from), axis);
  group.travelling?.stop();
  const box = boxIn(parent, to);
  const end = spanOf(box, axis);
  if (start.start === end.start && start.end === end.end) return;

  const ghost = paintedLike(to);
  Object.assign(
    ghost.style,
    axis === "x"
      ? { top: `${box.top}px`, height: `${box.height}px` }
      : { left: `${box.left}px`, width: `${box.width}px` },
  );
  // Behind the items and in front of the list, so the words stay readable as it passes.
  parent.append(ghost);
  const { duration, spans } = pillFrames(start, end);
  const travel = ghost.animate(
    spans.map((span) =>
      axis === "x"
        ? { left: `${span.start}px`, width: `${span.end - span.start}px` }
        : { top: `${span.start}px`, height: `${span.end - span.start}px` },
    ),
    { duration, fill: "both" },
  );
  const hide = to.animate([UNPAINTED, UNPAINTED], { duration, fill: "both" });
  const stop = () => {
    travel.cancel();
    hide.cancel();
    ghost.remove();
    if (group.travelling?.ghost === ghost) group.travelling = null;
  };
  group.travelling = { ghost, stop };
  travel.finished.then(stop, () => undefined);
}

export function useSlidingHighlight(
  element: RefObject<View | null>,
  { group: name, active, axis }: SlidingHighlight,
): void {
  useLayoutEffect(() => {
    const own = element.current as unknown as HTMLElement | null;
    if (!active || !own) return;
    const group = groupNamed(name);
    const { left } = group;
    group.left = null;
    const isSameChange = left && performance.now() - left.at < SAME_CHANGE_MS;
    if (isSameChange && left.element !== own && left.element.isConnected && !isMotionReduced()) {
      slide(group, left.element, own, axis);
    }
    return () => {
      group.left = { element: own, at: performance.now() };
    };
  }, [active, axis, element, name]);
}
