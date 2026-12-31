import Svg, { Circle, Ellipse, Path, Rect } from "react-native-svg";
import { withUnistyles } from "react-native-unistyles";
import type { Theme } from "@/styles/theme";

// The Wild OS boards draw their own 24 px line icons; these are their exact shapes, so the frame
// matches the boards rather than the nearest stock icon.
const SHAPES = {
  board: (
    <>
      <Rect x={3.5} y={4} width={5} height={16} rx={1.5} />
      <Rect x={10} y={4} width={5} height={10} rx={1.5} />
      <Rect x={16.5} y={4} width={4} height={13} rx={1.5} />
    </>
  ),
  chats: <Path d="M4 5.5h16v10H9l-5 4z" />,
  jobs: (
    <>
      <Path d="M7 3.5h7l4 4V19a1.5 1.5 0 0 1-1.5 1.5h-9.5A1.5 1.5 0 0 1 5.5 19V5A1.5 1.5 0 0 1 7 3.5z" />
      <Path d="M14 3.5V8h4" />
    </>
  ),
  templates: (
    <>
      <Rect x={9} y={3.5} width={6} height={4.5} rx={1.2} />
      <Rect x={3} y={16} width={5} height={4.5} rx={1.2} />
      <Rect x={9.5} y={16} width={5} height={4.5} rx={1.2} />
      <Rect x={16} y={16} width={5} height={4.5} rx={1.2} />
      <Path d="M12 8v4M5.5 16v-2.5a1.5 1.5 0 0 1 1.5-1.5h10a1.5 1.5 0 0 1 1.5 1.5V16M12 12v4" />
    </>
  ),
  schedules: (
    <>
      <Circle cx={12} cy={12} r={8} />
      <Path d="M12 7.5V12l3 2" />
    </>
  ),
  folder: (
    <Path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
  ),
  plus: <Path d="M12 5v14M5 12h14" />,
  shield: <Path d="M12 3l7 3v6c0 4.4-3 7.6-7 9-4-1.4-7-4.6-7-9V6z" />,
  shieldCheck: (
    <>
      <Path d="M12 3l7 3v6c0 4.4-3 7.6-7 9-4-1.4-7-4.6-7-9V6z" />
      <Path d="M9 12l2 2 4-4" />
    </>
  ),
  shieldAlert: (
    <>
      <Path d="M12 3l7 3v6c0 4.4-3 7.6-7 9-4-1.4-7-4.6-7-9V6z" />
      <Path d="M12 8.5v4M12 16h.01" />
    </>
  ),
  settings: (
    <>
      <Circle cx={12} cy={12} r={3} />
      <Path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </>
  ),
  back: <Path d="M15 6l-6 6 6 6" />,
  connections: (
    <>
      <Path d="M9 3v5M15 3v5M7 8h10v3a5 5 0 0 1-10 0z" />
      <Path d="M12 16v5" />
    </>
  ),
  mcp: (
    <>
      <Path d="M14.5 6.5a3.5 3.5 0 0 0 4.6 4.6L21 13l-8 8-2-2 8-8" />
      <Path d="M3 21l6-6M7 3l4 4-3 3-4-4z" />
    </>
  ),
  permissions: (
    <>
      <Rect x={5} y={10.5} width={14} height={10} rx={2} />
      <Path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" />
    </>
  ),
  notifications: (
    <>
      <Path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" />
      <Path d="M10 20.5a2 2 0 0 0 4 0" />
    </>
  ),
  appearance: (
    <>
      <Path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.6-.8 1.6-1.6 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-.9.7-1.6 1.6-1.6H16a5 5 0 0 0 5-5c0-4-4-7.4-9-7.4z" />
      <Circle cx={7.5} cy={11} r={1} />
      <Circle cx={12} cy={7.5} r={1} />
      <Circle cx={16.5} cy={11} r={1} />
    </>
  ),
  storage: (
    <>
      <Ellipse cx={12} cy={6} rx={7} ry={2.5} />
      <Path d="M5 6v12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5V6M5 12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5" />
    </>
  ),
  gauge: (
    <>
      <Path d="M4.5 16a8 8 0 1 1 15 0" />
      <Path d="M12 13l3.5-4" />
    </>
  ),
  search: (
    <>
      <Circle cx={11} cy={11} r={6.5} />
      <Path d="M16 16l4 4" />
    </>
  ),
  monitor: (
    <>
      <Rect x={3} y={4.5} width={18} height={12} rx={2} />
      <Path d="M9 20h6M12 16.5V20" />
    </>
  ),
  laptop: (
    <>
      <Rect x={5} y={5} width={14} height={10} rx={1.5} />
      <Path d="M2.5 18.5h19" />
    </>
  ),
  job: (
    <>
      <Rect x={5} y={8} width={14} height={11} rx={3} />
      <Path d="M12 4.5V8M9.5 13h.01M14.5 13h.01M3 12.5v2.5M21 12.5v2.5" />
      <Circle cx={12} cy={4} r={1} />
    </>
  ),
  answer: (
    <>
      <Path d="M9 7l-5 5 5 5" />
      <Path d="M4 12h10a6 6 0 0 1 6 6" />
    </>
  ),
  theme: (
    <>
      <Circle cx={12} cy={12} r={8} />
      <Path d="M12 4a8 8 0 0 0 0 16z" />
    </>
  ),
} as const;

export type ShellIconName = keyof typeof SHAPES;

export function ShellIcon({
  name,
  size = 17,
  color,
  strokeWidth = 2,
}: {
  name: ShellIconName;
  size?: number;
  color?: string;
  strokeWidth?: number;
}) {
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {SHAPES[name]}
    </Svg>
  );
}

const ThemedShellIcon = withUnistyles(ShellIcon);

const secondaryColor = (theme: Theme) => ({ color: theme.colors.foregroundSecondary });
const foregroundColor = (theme: Theme) => ({ color: theme.colors.foreground });
const successColor = (theme: Theme) => ({ color: theme.colors.statusDotSuccess });
const warningColor = (theme: Theme) => ({ color: theme.colors.statusDotWarning });
const accentForegroundColor = (theme: Theme) => ({
  color: theme.colors.accentForeground ?? theme.colors.surface0,
});

const TONES = {
  secondary: secondaryColor,
  foreground: foregroundColor,
  success: successColor,
  warning: warningColor,
  onAccent: accentForegroundColor,
} as const;

export type ShellIconTone = keyof typeof TONES;

/** A board icon in one of the theme's colours, so it follows light and dark. */
export function ToneIcon({
  name,
  size,
  tone = "secondary",
  strokeWidth,
}: {
  name: ShellIconName;
  size?: number;
  tone?: ShellIconTone;
  strokeWidth?: number;
}) {
  return (
    <ThemedShellIcon name={name} size={size} strokeWidth={strokeWidth} uniProps={TONES[tone]} />
  );
}
