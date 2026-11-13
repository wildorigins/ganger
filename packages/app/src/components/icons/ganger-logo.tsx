import Svg, { Circle, G, Path, Rect, SvgXml } from "react-native-svg";
import { useUnistyles } from "react-native-unistyles";

interface GangerLogoProps {
  size?: number;
  /** Draws the robot face alone in this colour, for places that tint or mask the mark. */
  color?: string;
  /** Keeps the full app tile at small sizes, as the window title does. */
  tile?: boolean;
}

// The Wild OS app icon (wildos-ganger), from the Wild OS Icons set.
const GANGER_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><defs><linearGradient id="gat" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ef6ee0"/><stop offset="1" stop-color="#9a1db4"/></linearGradient><linearGradient id="gag" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0.22"/><stop offset="0.55" stop-color="#fff" stop-opacity="0"/></linearGradient><linearGradient id="gab" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fdf2fd"/><stop offset="1" stop-color="#f1d3f3"/></linearGradient><linearGradient id="gaa" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f58fe6"/><stop offset="1" stop-color="#c13fcf"/></linearGradient></defs><g><rect x="70" y="40" width="170" height="160" rx="22" fill="url(#gab)"/></g><rect x="146" y="58" width="24" height="7" rx="3.5" fill="#e3b6e8"/><rect x="174" y="58" width="24" height="7" rx="3.5" fill="#e3b6e8"/><rect x="202" y="58" width="24" height="7" rx="3.5" fill="#e3b6e8"/><rect x="146" y="74" width="24" height="26" rx="6" fill="#ffffff"/><rect x="146" y="106" width="24" height="26" rx="6" fill="#ffffff"/><rect x="146" y="138" width="24" height="26" rx="6" fill="#ffffff"/><rect x="174" y="74" width="24" height="26" rx="6" fill="url(#gaa)"/><rect x="174" y="106" width="24" height="26" rx="6" fill="#ffffff"/><rect x="202" y="74" width="24" height="26" rx="6" fill="#ffffff"/><circle cx="214" cy="87" r="5" fill="#3dd68c"/><rect x="202" y="106" width="24" height="26" rx="6" fill="#ffffff"/><circle cx="214" cy="119" r="5" fill="#3dd68c"/><g><rect x="14" y="70" width="124" height="124" rx="30" fill="url(#gat)"/><rect x="14" y="70" width="124" height="124" rx="30" fill="url(#gag)"/><rect x="15.5" y="71.5" width="121" height="121" rx="28" fill="none" stroke="#fff" stroke-opacity="0.18" stroke-width="2"/><g transform="translate(76.0 132.0)"><rect x="-2.5" y="-38" width="5" height="12" rx="2.5" fill="#ffffff"/><circle cx="0" cy="-40" r="6" fill="#ffffff"/><rect x="-42" y="-6" width="8" height="20" rx="4" fill="#ffffff"/><rect x="34" y="-6" width="8" height="20" rx="4" fill="#ffffff"/><rect x="-32" y="-26" width="64" height="54" rx="16" fill="#ffffff"/><circle cx="-12" cy="-2" r="7" fill="#b02cc4"/><circle cx="12" cy="-2" r="7" fill="#b02cc4"/><rect x="-11" y="14" width="22" height="5" rx="2.5" fill="#b02cc4"/></g></g></svg>';

export function GangerLogo({ size = 64, color, tile = false }: GangerLogoProps) {
  const { theme } = useUnistyles();
  // Small sizes read better as the face alone than as the whole tile.
  if (color === undefined && (tile || size >= 32)) {
    return <SvgXml xml={GANGER_ICON} width={size} height={size} />;
  }
  const fill = color ?? theme.colors.foreground;
  return (
    <Svg width={size} height={size} viewBox="0 0 92 92" fill={fill}>
      <G transform="translate(46 55)">
        <Path
          fillRule="evenodd"
          d="M-16 -26H16A16 16 0 0 1 32 -10V12A16 16 0 0 1 16 28H-16A16 16 0 0 1 -32 12V-10A16 16 0 0 1 -16 -26ZM-19 -2A7 7 0 1 0 -5 -2A7 7 0 1 0 -19 -2ZM5 -2A7 7 0 1 0 19 -2A7 7 0 1 0 5 -2ZM-8.5 14H8.5A2.5 2.5 0 0 1 8.5 19H-8.5A2.5 2.5 0 0 1 -8.5 14Z"
        />
        <Rect x={-42} y={-6} width={8} height={20} rx={4} />
        <Rect x={34} y={-6} width={8} height={20} rx={4} />
        <Rect x={-2.5} y={-38} width={5} height={12} rx={2.5} />
        <Circle cx={0} cy={-40} r={6} />
      </G>
    </Svg>
  );
}
