import { useEffect, useState, type ReactNode } from "react";
import { View } from "react-native";
import {
  createAnimatedComponent,
  Easing,
  useAnimatedProps,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import Svg, { Circle, Path } from "react-native-svg";
import { withUnistyles } from "react-native-unistyles";
import { useLook } from "@/appearance/look-context";
import type { Theme } from "@/styles/theme";
import { isMotionReduced } from "./reduced-motion";
import { MARK_DRAW, RING_CLOSE } from "./springs";
import { WorkingWheel } from "./wheel";
import { CROSS_PATH, TICK_PATH, WHEEL_BOX, WHEEL_PEN, WHEEL_RADIUS } from "./wheel-shape";
import type { EndMark } from "./wheel-shape";

const AnimatedPath = createAnimatedComponent(Path);
const CENTRE = WHEEL_BOX / 2;
const EASE = Easing.bezier(0.22, 1, 0.3, 1);
/** Longer than either mark, so one dash covers it. */
const MARK_LENGTH = 24;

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
  const left = useSharedValue(drawn && !isMotionReduced() ? 1 : 0);
  useEffect(() => {
    left.value = withTiming(0, { duration: MARK_DRAW.duration, easing: EASE });
  }, [left]);
  const animatedProps = useAnimatedProps(() => ({ strokeDashoffset: left.value * MARK_LENGTH }));
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${WHEEL_BOX} ${WHEEL_BOX}`} aria-hidden>
      <Circle
        cx={CENTRE}
        cy={CENTRE}
        r={WHEEL_RADIUS}
        stroke={color}
        strokeWidth={WHEEL_PEN}
        fill="none"
      />
      <AnimatedPath
        animatedProps={animatedProps}
        d={end === "tick" ? TICK_PATH : CROSS_PATH}
        stroke={color}
        strokeWidth={WHEEL_PEN}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray={[MARK_LENGTH, MARK_LENGTH]}
        fill="none"
      />
    </Svg>
  );
}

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

/** The wheel while something works, and what it came to: the arcs close, then the mark draws. */
export function WorkMark({ working, end = null, children, rest = "", size = 16 }: WorkMarkProps) {
  const phase = working ? "working" : (end ?? `rest:${rest}`);
  const terminal = useLook() === "terminal";
  const [shown, setShown] = useState({ phase, fresh: false });
  const closed = useSharedValue(0);
  const closes = shown.phase === "working" && phase !== "working" && !terminal;
  useEffect(() => {
    if (shown.phase === phase) return;
    const settle = () => setShown({ phase, fresh: true });
    if (!closes || isMotionReduced()) {
      settle();
      return;
    }
    closed.value = withTiming(1, { duration: RING_CLOSE.duration, easing: EASE }, (finished) => {
      if (finished) scheduleOnRN(settle);
    });
    return () => {
      closed.value = 0;
    };
  }, [closed, closes, phase, shown.phase]);
  if (shown.phase === "working") return <WorkingWheel size={size} closed={closed} />;
  if (shown.phase === "tick") return <Tick end="tick" size={size} drawn={shown.fresh} />;
  if (shown.phase === "cross") return <Cross end="cross" size={size} drawn={shown.fresh} />;
  return <View>{children}</View>;
}
