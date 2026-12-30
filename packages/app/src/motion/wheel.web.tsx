import { useLayoutEffect, useMemo, useRef } from "react";
import { withUnistyles } from "react-native-unistyles";
import { useLook } from "@/appearance/look-context";
import type { Theme } from "@/styles/theme";
import { shareClock } from "./sheet.web";
import { TERMINAL_FRAMES } from "./wheel-shape";

export interface WheelProps {
  size?: number;
  color: string;
}

function useSharedClock<T extends Element>() {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    if (ref.current) shareClock(ref.current, { subtree: true });
  }, []);
  return ref;
}

/** The characters a terminal turns: a wheel for something running, a star for the status line. */
export function TerminalSpinner({
  kind = "wheel",
  size = 13,
  color,
}: {
  kind?: keyof typeof TERMINAL_FRAMES;
  size?: number;
  color: string;
}) {
  const ref = useSharedClock<HTMLSpanElement>();
  const style = useMemo(
    () => ({ color, fontSize: size, height: size, width: size }),
    [color, size],
  );
  return (
    <span ref={ref} aria-hidden className="gm-tty" style={style}>
      <span className={`gm-${kind}-strip`}>{[...TERMINAL_FRAMES[kind].characters].join("\n")}</span>
    </span>
  );
}

/** Two arcs on a ring, turning: something is working. The Terminal look turns characters. */
export function Wheel({ size = 16, color }: WheelProps) {
  const terminal = useLook() === "terminal";
  const ref = useSharedClock<SVGSVGElement>();
  const style = useMemo(() => ({ color }), [color]);
  if (terminal) return <TerminalSpinner size={Math.max(size, 13)} color={color} />;
  return (
    <svg
      ref={ref}
      aria-hidden
      className="gm-wheel"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      style={style}
    >
      <circle className="gm-track" cx="12" cy="12" r="10" />
      <g className="gm-sway">
        <circle className="gm-arc" cx="12" cy="12" r="10" pathLength={360} />
        <circle
          className="gm-arc"
          cx="12"
          cy="12"
          r="10"
          pathLength={360}
          transform="rotate(180 12 12)"
        />
      </g>
    </svg>
  );
}

const accent = (theme: Theme) => ({ color: theme.colors.accent });

export const WorkingWheel = withUnistyles(Wheel, accent);
export const WorkingTerminalSpinner = withUnistyles(TerminalSpinner, accent);
