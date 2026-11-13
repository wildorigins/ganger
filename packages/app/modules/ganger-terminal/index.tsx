import { requireNativeView } from "expo";
import { useCallback, useMemo } from "react";
import type { StyleProp, ViewStyle } from "react-native";

import type { GangerTerminalCellMetrics, GangerTerminalFrame, GangerTerminalTheme } from "./contract";
import { encodeTerminalCustomGlyphs, type GangerTerminalCustomGlyph } from "./custom-glyphs";
import { encodeTerminalFrame, type NativeGangerTerminalFrame } from "./frame-encoding";

export * from "./contract";

export interface GangerTerminalViewProps {
  frame: GangerTerminalFrame;
  theme: GangerTerminalTheme;
  fontFamily: string;
  /** Font size in points after the system font scale is applied. */
  fontSize: number;
  onCellMetrics?: (metrics: GangerTerminalCellMetrics) => void;
  style?: StyleProp<ViewStyle>;
}

interface NativeGangerTerminalViewProps extends Omit<
  GangerTerminalViewProps,
  "frame" | "onCellMetrics"
> {
  frame: NativeGangerTerminalFrame;
  customGlyphs: GangerTerminalCustomGlyph[];
  onCellMetrics?: (event: { nativeEvent: GangerTerminalCellMetrics }) => void;
}

const NativeGangerTerminalView = requireNativeView<NativeGangerTerminalViewProps>("GangerTerminal");
const CUSTOM_GLYPHS = encodeTerminalCustomGlyphs();

export function GangerTerminalView({ frame, onCellMetrics, ...props }: GangerTerminalViewProps) {
  const nativeFrame = useMemo(() => encodeTerminalFrame(frame), [frame]);
  const handleCellMetrics = useCallback(
    (event: { nativeEvent: GangerTerminalCellMetrics }) => onCellMetrics?.(event.nativeEvent),
    [onCellMetrics],
  );
  return (
    <NativeGangerTerminalView
      {...props}
      frame={nativeFrame}
      customGlyphs={CUSTOM_GLYPHS}
      onCellMetrics={handleCellMetrics}
    />
  );
}
