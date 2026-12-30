import { useEffect, useMemo, useState } from "react";
import { Text } from "react-native";
import Animated, {
  createAnimatedComponent,
  type SharedValue,
  useAnimatedProps,
  useAnimatedStyle,
} from "react-native-reanimated";
import Svg, { Circle } from "react-native-svg";
import { withUnistyles } from "react-native-unistyles";
import { useLook } from "@/appearance/look-context";
import { useRetainedPanelActive } from "@/components/retained-panel";
import type { Theme } from "@/styles/theme";
import { useMotionClock } from "./clock";
import { useMotionReduced } from "./reduced-motion";
import {
  TERMINAL_FRAMES,
  WHEEL_BOX,
  WHEEL_PEN,
  WHEEL_RADIUS,
  WHEEL_TRACK_OPACITY,
  wheelAt,
} from "./wheel-shape";

const AnimatedCircle = createAnimatedComponent(Circle);
const CENTRE = WHEEL_BOX / 2;
const AROUND = 2 * Math.PI * WHEEL_RADIUS;

export interface WheelProps {
  size?: number;
  color: string;
}

export function TerminalSpinner({
  kind = "wheel",
  size = 13,
  color,
}: {
  kind?: keyof typeof TERMINAL_FRAMES;
  size?: number;
  color: string;
}) {
  const active = useRetainedPanelActive();
  const { characters, every } = TERMINAL_FRAMES[kind];
  const frames = useMemo(() => [...characters], [characters]);
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(
      () => setFrame(Math.floor(Date.now() / every) % frames.length),
      every,
    );
    return () => clearInterval(timer);
  }, [active, every, frames]);
  const style = useMemo(
    () => ({ color, fontSize: size, lineHeight: size + 2, width: size }) as const,
    [color, size],
  );
  return (
    <Text aria-hidden style={style}>
      {frames[frame]}
    </Text>
  );
}

/** One of the two arcs. `closed` runs from 0 to 1 as a finished step joins them into a ring. */
function Arc({
  time,
  closed,
  reduced,
  color,
  rotation,
}: {
  time: SharedValue<number>;
  closed?: SharedValue<number>;
  reduced: boolean;
  color: string;
  rotation: number;
}) {
  const animatedProps = useAnimatedProps(() => {
    const { sweep } = wheelAt(time.value, reduced);
    const shown = sweep + (180 - sweep) * (closed?.value ?? 0);
    return { strokeDasharray: [(shown / 360) * AROUND, AROUND] };
  });
  return (
    <AnimatedCircle
      animatedProps={animatedProps}
      cx={CENTRE}
      cy={CENTRE}
      r={WHEEL_RADIUS}
      stroke={color}
      strokeWidth={WHEEL_PEN}
      strokeLinecap="round"
      fill="none"
      rotation={rotation}
      originX={CENTRE}
      originY={CENTRE}
    />
  );
}

/** Two arcs on a ring, turning: something is working. The Terminal look turns characters. */
export function Wheel({
  size = 16,
  color,
  closed,
}: WheelProps & {
  closed?: SharedValue<number>;
}) {
  const terminal = useLook() === "terminal";
  if (terminal) return <TerminalSpinner size={Math.max(size, 13)} color={color} />;
  return <Arcs size={size} color={color} closed={closed} />;
}

function Arcs({
  size,
  color,
  closed,
}: {
  size: number;
  color: string;
  closed?: SharedValue<number>;
}) {
  const time = useMotionClock();
  const reduced = useMotionReduced();
  const turnStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${wheelAt(time.value, reduced).turn}deg` }],
  }));
  const style = useMemo(() => [{ width: size, height: size }, turnStyle], [size, turnStyle]);
  return (
    <Animated.View aria-hidden style={style}>
      <Svg width={size} height={size} viewBox={`0 0 ${WHEEL_BOX} ${WHEEL_BOX}`}>
        <Circle
          cx={CENTRE}
          cy={CENTRE}
          r={WHEEL_RADIUS}
          stroke={color}
          strokeWidth={WHEEL_PEN}
          opacity={WHEEL_TRACK_OPACITY}
          fill="none"
        />
        <Arc time={time} closed={closed} reduced={reduced} color={color} rotation={0} />
        <Arc time={time} closed={closed} reduced={reduced} color={color} rotation={180} />
      </Svg>
    </Animated.View>
  );
}

const accent = (theme: Theme) => ({ color: theme.colors.accent });

export const WorkingWheel = withUnistyles(Wheel, accent);
export const WorkingTerminalSpinner = withUnistyles(TerminalSpinner, accent);
