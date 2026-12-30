import { isMotionReduced } from "./reduced-motion";

/**
 * React takes a closed surface out of the page at once. This leaves a picture of it in its place,
 * which nothing can press or read, for as long as it takes to leave.
 */
export function leaveBehind(element: HTMLElement): HTMLElement | null {
  if (isMotionReduced() || document.hidden || !element.checkVisibility()) return null;
  const rect = element.getBoundingClientRect();
  if (rect.right <= 0 || rect.bottom <= 0) return null;
  const picture = element.cloneNode(true) as HTMLElement;
  picture.removeAttribute("id");
  for (const part of [picture, ...picture.querySelectorAll("[data-testid]")]) {
    part.removeAttribute("data-testid");
  }
  for (const live of picture.querySelectorAll("iframe,webview,video")) live.remove();
  Object.assign(picture.style, {
    position: "fixed",
    inset: "auto",
    left: `${rect.left}px`,
    top: `${rect.top}px`,
    width: `${element.offsetWidth}px`,
    height: `${element.offsetHeight}px`,
    maxWidth: "none",
    maxHeight: "none",
    margin: "0",
    animation: "none",
  });

  // A tab can have a look of its own, whose colours reach its menus through this wrapper.
  const look = element.closest("[data-look]");
  const holder =
    look && look !== document.documentElement
      ? (look.cloneNode(false) as HTMLElement)
      : document.createElement("div");
  holder.inert = true;
  holder.setAttribute("aria-hidden", "true");
  holder.append(picture);
  document.body.append(holder);

  const lists = element.querySelectorAll("*");
  picture.querySelectorAll("*").forEach((part, index) => {
    const from = lists[index];
    if (from?.scrollTop) part.scrollTop = from.scrollTop;
  });
  return picture;
}

/** Takes the picture away once its last animation is over. */
export function dropAfter(picture: HTMLElement, animation: Animation | null): void {
  const holder = picture.parentElement;
  const drop = () => holder?.remove();
  if (animation) animation.finished.then(drop, drop);
  else drop();
}
