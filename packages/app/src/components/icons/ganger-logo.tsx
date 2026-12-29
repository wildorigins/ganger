import Svg, { Path, SvgXml } from "react-native-svg";
import { useUnistyles } from "react-native-unistyles";

interface GangerLogoProps {
  size?: number;
  /** Draws the one-colour version in this colour, for places that tint or mask the mark. */
  color?: string;
  /** Keeps the full-colour icon at small sizes, as the window title does. */
  tile?: boolean;
}

// The Wild OS app icon, the same file as packages/desktop/assets/wildos-ganger.svg.
const GANGER_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256"><defs><filter id="gcas" x="-25%" y="-25%" width="150%" height="150%"><feGaussianBlur in="SourceAlpha" stdDeviation="7"/><feOffset dx="0" dy="7" result="offset"/><feFlood flood-color="#060c2a" flood-opacity="0.35"/><feComposite in2="offset" operator="in"/><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter><linearGradient id="gcaa" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#cf9bff"/><stop offset="1" stop-color="#7c3aed"/></linearGradient><linearGradient id="gcab" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8a60e0"/><stop offset="1" stop-color="#472399"/></linearGradient></defs><g filter="url(#gcas)"><rect x="4" y="92" width="104" height="120" rx="32" fill="url(#gcab)"/><rect x="16.0" y="138" width="14" height="22.4" rx="7.0" fill="#ffffff"/><rect x="44.0" y="138" width="14" height="22.4" rx="7.0" fill="#ffffff"/><rect x="148" y="92" width="104" height="120" rx="32" fill="url(#gcab)"/><rect x="198.0" y="138" width="14" height="22.4" rx="7.0" fill="#ffffff"/><rect x="226.0" y="138" width="14" height="22.4" rx="7.0" fill="#ffffff"/><clipPath id="gcax"><rect x="4" y="92" width="104" height="120" rx="32"/><rect x="148" y="92" width="104" height="120" rx="32"/></clipPath><g clip-path="url(#gcax)"><rect x="60" y="42" width="136" height="180" rx="48" fill="#120722" opacity=".34"/></g><rect x="68" y="50" width="120" height="172" rx="40" fill="url(#gcaa)"/><rect x="96.0" y="96" width="20" height="32.0" rx="10.0" fill="#ffffff"/><rect x="140.0" y="96" width="20" height="32.0" rx="10.0" fill="#ffffff"/></g></svg>';

export function GangerLogo({ size = 64, color, tile = false }: GangerLogoProps) {
  const { theme } = useUnistyles();
  // Small sizes read better in one colour, unless the place asks for the app icon itself.
  if (color === undefined && (tile || size >= 32)) {
    return <SvgXml xml={GANGER_ICON} width={size} height={size} />;
  }
  const fill = color ?? theme.colors.foreground;
  return (
    <Svg width={size} height={size} viewBox="0 0 256 256" fill={fill}>
      <Path
        fillRule="evenodd"
        d="M108 50H148A40 40 0 0 1 188 90V182A40 40 0 0 1 148 222H108A40 40 0 0 1 68 182V90A40 40 0 0 1 108 50ZM106 94a11 11 0 0 0-11 11V121a11 11 0 0 0 22 0V105a11 11 0 0 0-11-11ZM150 94a11 11 0 0 0-11 11V121a11 11 0 0 0 22 0V105a11 11 0 0 0-11-11Z"
      />
      <Path
        fillRule="evenodd"
        d="M54 92H36A32 32 0 0 0 4 124V180A32 32 0 0 0 36 212H54ZM30 134a8 8 0 0 0-8 8V154a8 8 0 0 0 16 0V142a8 8 0 0 0-8-8ZM202 92H220A32 32 0 0 1 252 124V180A32 32 0 0 1 220 212H202ZM226 134a8 8 0 0 0-8 8V154a8 8 0 0 0 16 0V142a8 8 0 0 0-8-8Z"
      />
    </Svg>
  );
}
