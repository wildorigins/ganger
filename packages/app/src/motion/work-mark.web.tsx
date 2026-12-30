import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { withUnistyles } from "react-native-unistyles";
import { useLook } from "@/appearance/look-context";
import type { Theme } from "@/styles/theme";
import { move } from "./move";
import { isMotionReduced } from "./reduced-motion";
import { MARK_DRAW, RING_CLOSE, SPRINGS } from "./springs";
import { WorkingWheel } from "./wheel";
import { CROSS_PATH, TICK_PATH, type EndMark } from "./wheel-shape";

function DrawnMark({
  end,
  size,
  drawn,
  color,
}: {
  end: EndMark;
  size: number;
  drawn: boolean;
  color: string;
}) {
  const path = useRef<SVGPathElement>(null);
  useLayoutEffect(() => {
    if (!drawn) return;
    move(
      path.current,
      [
        { strokeDasharray: "1 1", strokeDashoffset: 1 },
        { strokeDasharray: "1 1", strokeDashoffset: 0 },
      ],
      MARK_DRAW,
    );
  }, [drawn]);
  return (
    <svg
      aria-hidden
      data-mark={end}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke={color}
      strokeWidth={2.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={BLOCK}
    >
      <circle cx="12" cy="12" r="10" />
      <path ref={path} pathLength={1} d={end === "tick" ? TICK_PATH : CROSS_PATH} />
    </svg>
  );
}

const BLOCK = { display: "block", flex: "none" } as const;
const HOLDER = { display: "flex", flex: "none", alignItems: "center" } as const;

const Tick = withUnistyles(DrawnMark, (theme: Theme) => ({ color: theme.colors.statusDotSuccess }));
const Cross = withUnistyles(DrawnMark, (theme: Theme) => ({ color: theme.colors.statusDotDanger }));

export interface WorkMarkProps {
  working: boolean;
  /** What the wheel turns into. Without one it gives way to `children`. */
  end?: EndMark | null;
  children?: ReactNode;
  /** Names what `children` shows, so a change from one to another can be seen. */
  rest?: string;
  size?: number;
}

/** Joins the wheel's arcs into a ring from wherever they are. */
function closeArcs(holder: Element | null): Animation[] {
  return [...(holder?.querySelectorAll(".gm-arc") ?? [])].map((arc) =>
    arc.animate(
      [{ strokeDasharray: getComputedStyle(arc).strokeDasharray }, { strokeDasharray: "180 360" }],
      { ...RING_CLOSE, fill: "forwards" },
    ),
  );
}

/** The wheel while something works, and what it came to: the arcs close, then the mark draws. */
export function WorkMark({ working, end = null, children, rest = "", size = 16 }: WorkMarkProps) {
  const phase = working ? "working" : (end ?? `rest:${rest}`);
  const terminal = useLook() === "terminal";
  const holder = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState({ phase, fresh: false });
  const closes = shown.phase === "working" && !terminal;
  useLayoutEffect(() => {
    if (shown.phase === phase) return;
    const settle = () => setShown({ phase, fresh: true });
    const visible = holder.current?.checkVisibility() ?? false;
    const arcs = closes && visible && !isMotionReduced() ? closeArcs(holder.current) : [];
    if (arcs.length === 0) {
      settle();
      return;
    }
    let current = true;
    void Promise.all(arcs.map((arc) => arc.finished)).then(
      () => (current ? settle() : undefined),
      () => undefined,
    );
    return () => {
      current = false;
      for (const arc of arcs) arc.cancel();
    };
  }, [closes, phase, shown.phase]);
  const pops = shown.fresh && shown.phase.startsWith("rest:");
  useLayoutEffect(() => {
    if (pops)
      move(holder.current, [{ transform: "scale(.2)" }, { transform: "none" }], SPRINGS.item);
  }, [pops, shown]);
  let mark: ReactNode = children;
  if (shown.phase === "working") mark = <WorkingWheel size={size} />;
  else if (shown.phase === "tick") mark = <Tick end="tick" size={size} drawn={shown.fresh} />;
  else if (shown.phase === "cross") mark = <Cross end="cross" size={size} drawn={shown.fresh} />;
  return (
    <span ref={holder} style={HOLDER}>
      {mark}
    </span>
  );
}
