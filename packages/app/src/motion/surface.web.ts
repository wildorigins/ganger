import { useLayoutEffect, type RefObject } from "react";
import type { View } from "react-native";
import { dropAfter, leaveBehind } from "./leave-behind.web";
import { move } from "./move";
import { currentOpener, type Opener } from "./opener.web";
import {
  LEAVE,
  MENU_CLOSE,
  MENU_OPEN,
  QUICK,
  SCRIM_IN,
  SCRIM_OUT,
  SMALL_TRAVEL,
  SPRINGS,
  TIP_OPEN,
  springCurve,
  type Spring,
} from "./springs";
import type { SurfaceKind } from "./surface";

/** A tooltip that follows another this closely is there at once, as in Wild OS. */
const WARM_MS = 500;
/** A dialog is fully drawn once it has grown this many times less than its size. */
const DRAWN_EARLY = 2.6;
/** What a dialog grows from when no button opened it. */
const NO_OPENER_SCALE = 0.94;

let lastTipLeftAt = Number.NEGATIVE_INFINITY;

/** The dialog between its button and its place, `growth` going from 0 to 1. */
function growthFrame(card: DOMRect, opener: DOMRect | null, growth: number): Keyframe {
  const opacity = Math.max(0, Math.min(1, growth * DRAWN_EARLY));
  const rest = 1 - growth;
  if (!opener) return { opacity, transform: `scale(${1 - (1 - NO_OPENER_SCALE) * rest})` };
  const x = (opener.left + opener.width / 2 - card.left - card.width / 2) * rest;
  const y = (opener.top + opener.height / 2 - card.top - card.height / 2) * rest;
  const scaleX = 1 - (1 - opener.width / card.width) * rest;
  const scaleY = 1 - (1 - opener.height / card.height) * rest;
  return { opacity, transform: `translate(${x}px,${y}px) scale(${scaleX},${scaleY})` };
}

function grow(card: HTMLElement, opener: Opener | null, spring: Spring, away: boolean) {
  const { duration, samples } = springCurve(spring);
  const rect = card.getBoundingClientRect();
  const from = opener?.rect() ?? null;
  const frames = samples.map((at) => growthFrame(rect, from, away ? 1 - at : at));
  return move(card, frames, { duration, easing: "linear" });
}

const CLEAR = "rgba(0, 0, 0, 0)";

/** The dimmed layer around a dialog: what the card is in, or a layer beside it. */
function scrimAround(card: HTMLElement): HTMLElement | null {
  const parent = card.parentElement;
  const layers = parent ? [parent, ...parent.children] : [];
  const scrim = layers.find(
    (layer) => layer !== card && getComputedStyle(layer).backgroundColor !== CLEAR,
  );
  return (scrim as HTMLElement | undefined) ?? null;
}

function dim(scrim: HTMLElement, away: boolean): void {
  const { backgroundColor } = getComputedStyle(scrim);
  const clear = { backgroundColor: "transparent" };
  const dimmed = { backgroundColor };
  move(scrim, away ? [dimmed, clear] : [clear, dimmed], away ? SCRIM_OUT : SCRIM_IN);
}

function leaveScrimBehind(scrim: HTMLElement | null, card: HTMLElement): void {
  if (!scrim) return;
  const { backgroundColor } = getComputedStyle(scrim);
  const picture = document.createElement("div");
  Object.assign(picture.style, { position: "fixed", inset: "0", backgroundColor });
  card.before(picture);
  dim(picture, true);
}

function openDialog(card: HTMLElement): () => void {
  const opener = currentOpener();
  const scrim = scrimAround(card);
  if (scrim) dim(scrim, false);
  const arriving = grow(card, opener, SPRINGS.dialog, false);
  return () => {
    arriving?.cancel();
    const picture = leaveBehind(card);
    if (!picture) return;
    leaveScrimBehind(scrim, picture);
    dropAfter(picture, grow(picture, opener, SPRINGS.dialogAway, true));
  };
}

function opensUpwards(surface: HTMLElement): boolean {
  const opener = currentOpener()?.rect();
  return Boolean(opener && surface.getBoundingClientRect().bottom <= opener.top + SMALL_TRAVEL);
}

/** A panel that comes in from the right-hand edge and goes back there. */
function openDrawer(drawer: HTMLElement): () => void {
  const away = { transform: "translateX(100%)" };
  const there = { transform: "none" };
  const arriving = move(drawer, [away, there], springCurve(SPRINGS.open));
  return () => {
    arriving?.cancel();
    const picture = leaveBehind(drawer);
    if (picture) dropAfter(picture, move(picture, [there, away], springCurve(SPRINGS.close)));
  };
}

function openSurface(
  surface: HTMLElement,
  kind: Exclude<SurfaceKind, "dialog" | "drawer">,
): () => void {
  let arriving: Animation | null = null;
  if (kind === "tip") {
    const isWarm = performance.now() - lastTipLeftAt < WARM_MS;
    if (!isWarm) arriving = move(surface, { opacity: [0, 1] }, TIP_OPEN);
  } else {
    const travel = kind === "toast" || opensUpwards(surface) ? SMALL_TRAVEL : -SMALL_TRAVEL;
    arriving = move(
      surface,
      [
        { opacity: 0, transform: `translateY(${travel}px)` },
        { opacity: 1, transform: "none" },
      ],
      MENU_OPEN,
    );
  }
  return () => {
    if (kind === "tip") lastTipLeftAt = performance.now();
    arriving?.cancel();
    const picture = leaveBehind(surface);
    if (!picture) return;
    if (kind === "toast") {
      const down = { opacity: 0, transform: `translateY(${SMALL_TRAVEL}px)` };
      dropAfter(picture, move(picture, [{ opacity: 1, transform: "none" }, down], LEAVE));
      return;
    }
    const timing = kind === "menu" ? MENU_CLOSE : QUICK;
    dropAfter(picture, move(picture, { opacity: [1, 0] }, timing));
  };
}

export function useSurfaceMotion(
  element: RefObject<View | null>,
  kind: SurfaceKind | null,
  placed: boolean,
): void {
  // Its clean-up runs while the surface is still in the page, which is when it can be pictured.
  useLayoutEffect(() => {
    const surface = element.current as unknown as HTMLElement | null;
    if (!kind || !placed || !surface) return;
    if (kind === "drawer") return openDrawer(surface);
    return kind === "dialog" ? openDialog(surface) : openSurface(surface, kind);
  }, [element, kind, placed]);
}
