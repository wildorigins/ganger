import { useEffect } from "react";
import {
  cancelAnimation,
  createAnimatedComponent,
  Easing,
  useAnimatedProps,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import Svg, { Defs, LinearGradient, Path, Stop } from "react-native-svg";
import { isWeb } from "@/constants/platform";

// The Wild OS mark as the boot animation draws it (branding/logo/wild-os-mark.svg in Wild OS):
// the W and its spark in the dawn gradient, with a light running along the W's edge.
const W_PATH =
  "M37 17 L50.34 40 L64.75 64.84 L79.16 40 L92.5 17 L105.84 40 L134.26 89 L120.76 112.28 L92.5 63.55 L64.91 111.12 L23.66 40Z";
const SPARK_PATH = "M148.5 17 L162 40 L148.5 63 L135 40Z";
const VIEW_BOX = "18 -10.5 150 150";

// Measured from W_PATH; the light is a dash this long that travels once round the outline.
const W_OUTLINE = 441;
const LIGHT = 90;
const LAP_MS = 2400;

const WEB_KEYFRAMES_ID = "wild-os-mark-light";
const WEB_KEYFRAMES = `@keyframes wild-os-mark-light { from { stroke-dashoffset: ${LIGHT}; } to { stroke-dashoffset: ${LIGHT - W_OUTLINE}; } }`;

const AnimatedPath = createAnimatedComponent(Path);
const LIGHT_STYLE = { animation: `wild-os-mark-light ${LAP_MS}ms linear infinite` };

function ensureWebKeyframes() {
  if (document.getElementById(WEB_KEYFRAMES_ID)) return;
  const style = document.createElement("style");
  style.id = WEB_KEYFRAMES_ID;
  style.textContent = WEB_KEYFRAMES;
  document.head.appendChild(style);
}

function MarkGradients() {
  return (
    <Defs>
      <LinearGradient
        id="wildMarkFill"
        gradientUnits="userSpaceOnUse"
        x1="0"
        y1="17"
        x2="0"
        y2="113"
      >
        <Stop offset="0" stopColor="#b4caff" />
        <Stop offset="0.5" stopColor="#7d97ec" />
        <Stop offset="1" stopColor="#f0a3ae" />
      </LinearGradient>
      <LinearGradient
        id="wildMarkLight"
        gradientUnits="userSpaceOnUse"
        x1="20"
        y1="0"
        x2="165"
        y2="0"
      >
        <Stop offset="0" stopColor="#cfdcff" />
        <Stop offset="0.5" stopColor="#ffffff" />
        <Stop offset="1" stopColor="#ffd2c8" />
      </LinearGradient>
    </Defs>
  );
}

function WebMark({ size }: { size: number }) {
  useEffect(() => {
    ensureWebKeyframes();
  }, []);
  // Plain SVG on web so the glow can use the same drop-shadow filter as the boot frames.
  return (
    <svg width={size} height={size} viewBox={VIEW_BOX} overflow="visible" aria-hidden>
      <defs>
        <linearGradient
          id="wildMarkFill"
          gradientUnits="userSpaceOnUse"
          x1="0"
          y1="17"
          x2="0"
          y2="113"
        >
          <stop offset="0" stopColor="#b4caff" />
          <stop offset="0.5" stopColor="#7d97ec" />
          <stop offset="1" stopColor="#f0a3ae" />
        </linearGradient>
        <linearGradient
          id="wildMarkLight"
          gradientUnits="userSpaceOnUse"
          x1="20"
          y1="0"
          x2="165"
          y2="0"
        >
          <stop offset="0" stopColor="#cfdcff" />
          <stop offset="0.5" stopColor="#ffffff" />
          <stop offset="1" stopColor="#ffd2c8" />
        </linearGradient>
        <filter
          id="wildMarkGlow"
          filterUnits="userSpaceOnUse"
          x="-20"
          y="-40"
          width="230"
          height="200"
        >
          <feDropShadow
            dx="0"
            dy="0"
            stdDeviation="1.5"
            floodColor="#b9cfff"
            floodOpacity="0.95"
            result="a"
          />
          <feDropShadow
            in="a"
            dx="0"
            dy="0"
            stdDeviation="5"
            floodColor="#8fb4ff"
            floodOpacity="0.6"
          />
        </filter>
      </defs>
      <path d={W_PATH} fill="url(#wildMarkFill)" />
      <path d={SPARK_PATH} fill="url(#wildMarkFill)" />
      <path
        d={W_PATH}
        fill="none"
        stroke="url(#wildMarkLight)"
        strokeWidth={2.4}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray={`${LIGHT} ${W_OUTLINE}`}
        filter="url(#wildMarkGlow)"
        style={LIGHT_STYLE}
      />
    </svg>
  );
}

function NativeMark({ size }: { size: number }) {
  const offset = useSharedValue(LIGHT);

  useEffect(() => {
    offset.value = withRepeat(
      withTiming(LIGHT - W_OUTLINE, { duration: LAP_MS, easing: Easing.linear }),
      -1,
      false,
    );
    return () => cancelAnimation(offset);
  }, [offset]);

  const lightProps = useAnimatedProps(() => ({ strokeDashoffset: offset.value }));

  return (
    <Svg width={size} height={size} viewBox={VIEW_BOX}>
      <MarkGradients />
      <Path d={W_PATH} fill="url(#wildMarkFill)" />
      <Path d={SPARK_PATH} fill="url(#wildMarkFill)" />
      <AnimatedPath
        d={W_PATH}
        fill="none"
        stroke="url(#wildMarkLight)"
        strokeWidth={2.4}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray={[LIGHT, W_OUTLINE]}
        animatedProps={lightProps}
      />
    </Svg>
  );
}

export function WildOsMarkLoading({ size }: { size: number }) {
  return isWeb ? <WebMark size={size} /> : <NativeMark size={size} />;
}
