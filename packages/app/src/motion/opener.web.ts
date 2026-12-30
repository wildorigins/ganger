/** A dialog that opens later than this after a press did not come from it. */
const OPENS_WITHIN_MS = 2000;

let pressed: { element: Element; rect: DOMRect; at: number } | null = null;

function remember(target: EventTarget | null): void {
  const element = target instanceof Element ? target.closest("[role],[tabindex],button,a") : null;
  pressed = element
    ? { element, rect: element.getBoundingClientRect(), at: performance.now() }
    : null;
}

if (typeof document !== "undefined") {
  document.addEventListener("pointerdown", (event) => remember(event.target), true);
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Enter" || event.key === " ") remember(document.activeElement);
    },
    true,
  );
}

export interface Opener {
  /** Where it is now, or where it was when it has gone. */
  rect: () => DOMRect;
}

/** The button whose press opened what is appearing now. */
export function currentOpener(): Opener | null {
  if (!pressed || performance.now() - pressed.at > OPENS_WITHIN_MS) return null;
  const { element, rect } = pressed;
  return { rect: () => (element.checkVisibility() ? element.getBoundingClientRect() : rect) };
}
