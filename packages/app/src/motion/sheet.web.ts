import { TERMINAL_FRAMES } from "./wheel-shape";

export const ROLL_CLASS = "gm-roll";
export const SHINE_CLASS = "gm-shine";

const STYLE_ID = "ganger-motion";

const strip = (name: "wheel" | "star") => {
  const { characters, every } = TERMINAL_FRAMES[name];
  const count = [...characters].length;
  return `.gm-${name}-strip { animation: gm-strip ${count * every}ms steps(${count}) infinite; }`;
};

// Every loop here is plain CSS, so the browser drops it with the element: a hidden tab, a finished
// step or a chat at rest animates nothing.
const RULES = `
.gm-wheel { display: block; flex: none; animation: gm-turn 1904ms linear infinite; }
.gm-wheel circle { fill: none; stroke: currentColor; stroke-width: 2.4; stroke-linecap: round; }
.gm-wheel .gm-track { opacity: .2; }
.gm-sway { transform-origin: 12px 12px; animation: gm-sway 1496ms cubic-bezier(.37,0,.63,1) -748ms infinite alternate; }
.gm-arc { stroke-dasharray: 51.6 360; animation: gm-breathe 1496ms cubic-bezier(.37,0,.63,1) -1319ms infinite alternate; }
.gm-tty { display: block; flex: none; overflow: hidden; line-height: 1; text-align: center; user-select: none; }
.gm-tty > span { display: block; white-space: pre; }
${strip("wheel")}
${strip("star")}
.gm-roll { display: inline-grid; grid-template-columns: minmax(0, auto); max-width: 100%; overflow: hidden; vertical-align: bottom; }
.gm-roll > span { grid-area: 1 / 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.gm-shine { background: linear-gradient(100deg, var(--gm-dim) 40%, var(--gm-lit) 50%, var(--gm-dim) 60%) 0 0 / 300% 100%; -webkit-background-clip: text; background-clip: text; color: transparent !important; animation: gm-shine 2s linear infinite; }
@keyframes gm-turn { to { transform: rotate(360deg); } }
@keyframes gm-sway { from { transform: rotate(-34.4deg); } to { transform: rotate(34.4deg); } }
@keyframes gm-breathe { from { stroke-dasharray: 31.5 360; } to { stroke-dasharray: 71.6 360; } }
@keyframes gm-strip { to { transform: translateY(-100%); } }
@keyframes gm-shine { from { background-position: 100% 0; } to { background-position: 0 0; } }
[data-less-motion] .gm-sway, [data-less-motion] .gm-arc { animation: none; }
[data-less-motion] .gm-roll { display: inline-grid; grid-template-columns: minmax(0, auto); max-width: 100%; overflow: hidden; vertical-align: bottom; }
.gm-roll > span { grid-area: 1 / 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.gm-shine { animation: none; background: none; color: var(--gm-dim) !important; }
`;

const LOOPS = new Set(["gm-turn", "gm-sway", "gm-breathe", "gm-strip"]);

/** Puts an element's loops on the page's own clock, so every wheel on screen turns together. */
export function shareClock(element: Element, options?: GetAnimationsOptions): void {
  for (const animation of element.getAnimations?.(options) ?? []) {
    if (animation instanceof CSSAnimation && LOOPS.has(animation.animationName)) {
      animation.startTime = 0;
    }
  }
}

function install(): void {
  if (typeof document === "undefined" || document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = RULES;
  document.head.append(style);
  // A tab brought back from being hidden starts its loops again, out of step.
  document.addEventListener("animationstart", (event) => {
    if (LOOPS.has(event.animationName) && event.target instanceof Element) {
      shareClock(event.target);
    }
  });
}

install();
