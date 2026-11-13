import { useCallback, useMemo } from "react";
import { Pressable, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import {
  closeDesktopWindow,
  minimizeDesktopWindow,
  toggleDesktopMaximize,
} from "@/desktop/electron/window";
import {
  getDesktopWindowControlsPresentation,
  type DesktopWindowControlsPresentation,
} from "@/desktop/window-chrome-presentation";
import { useCustomDesktopWindowControls } from "@/utils/desktop-window";
import type { Theme } from "@/styles/theme";

type WindowControlKind = "minimize" | "maximize" | "restore" | "close";

// The Wild OS window frame's glyphs (wildos-ui WindowButton): 12 unit paths drawn at 11px,
// 1.3 strokes (1.2 for the squares), flat ends on minimise and round ones on close.
const GLYPH_PATHS: Record<WindowControlKind, string> = {
  minimize: "M1.5 6h9",
  maximize:
    "M3.3 1.5h5.4a1.8 1.8 0 0 1 1.8 1.8v5.4a1.8 1.8 0 0 1-1.8 1.8H3.3a1.8 1.8 0 0 1-1.8-1.8V3.3a1.8 1.8 0 0 1 1.8-1.8z",
  restore:
    "M3.6 3.5h4.7a1.4 1.4 0 0 1 1.4 1.4v4.7a1.4 1.4 0 0 1-1.4 1.4H3.6a1.4 1.4 0 0 1-1.4-1.4V4.9a1.4 1.4 0 0 1 1.4-1.4zM4.4 1.5h4.9a1.8 1.8 0 0 1 1.8 1.8v4.9",
  close: "M2 2l8 8M10 2l-8 8",
};

function WindowControlGlyph({
  kind,
  color,
  size,
  strokeWidth,
}: {
  kind: WindowControlKind;
  color: string;
  size: number;
  strokeWidth: number;
}) {
  const square = kind === "maximize" || kind === "restore";
  return (
    <Svg width={size} height={size} viewBox="0 0 12 12" style={styles.glyph}>
      <Path
        d={GLYPH_PATHS[kind]}
        fill="none"
        stroke={color}
        strokeWidth={square ? strokeWidth - 0.1 : strokeWidth}
        strokeLinecap={kind === "close" ? "round" : "butt"}
        strokeLinejoin="round"
      />
    </Svg>
  );
}

const ThemedWindowControlGlyph = withUnistyles(WindowControlGlyph);
const inkGlyphMapping = (theme: Theme) => ({ color: theme.colors.foreground });
const whiteGlyphMapping = () => ({ color: "#ffffff" });

function WindowControl({
  kind,
  label,
  onPress,
  presentation,
}: {
  kind: WindowControlKind;
  label: string;
  onPress: () => void;
  presentation: DesktopWindowControlsPresentation;
}) {
  const glyph = useCallback(
    ({ hovered, pressed }: { hovered?: boolean; pressed: boolean }) => {
      const highlighted = hovered || pressed;
      const closeHighlighted = kind === "close" && highlighted;
      return (
        <View
          style={[
            styles.controlSurface,
            presentation.hoverShape === "circle"
              ? styles.circularControlSurface
              : styles.fullControlSurface,
            highlighted ? styles.controlHovered : null,
            closeHighlighted ? styles.closeHovered : null,
            closeHighlighted && pressed ? styles.closePressed : null,
          ]}
        >
          <ThemedWindowControlGlyph
            kind={kind}
            size={presentation.glyphSize}
            strokeWidth={presentation.glyphStrokeWidth}
            uniProps={closeHighlighted ? whiteGlyphMapping : inkGlyphMapping}
          />
        </View>
      );
    },
    [kind, presentation],
  );
  const controlStyle = useMemo(
    () => [styles.control, { width: presentation.controlWidth }],
    [presentation.controlWidth],
  );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={controlStyle}
    >
      {glyph}
    </Pressable>
  );
}

export function DesktopWindowControls() {
  const { t } = useTranslation();
  const { visible, mode, isMaximized } = useCustomDesktopWindowControls();
  const minimize = useCallback(() => void minimizeDesktopWindow(), []);
  const toggleMaximize = useCallback(() => void toggleDesktopMaximize(), []);
  const close = useCallback(() => void closeDesktopWindow(), []);
  if (!visible || !mode) return null;
  const presentation = getDesktopWindowControlsPresentation(mode);

  return (
    <View
      style={[styles.controls, { height: presentation.controlHeight }]}
      testID="desktop-window-controls"
    >
      <WindowControl
        kind="minimize"
        label={t("desktop.windowControls.minimize")}
        onPress={minimize}
        presentation={presentation}
      />
      <WindowControl
        kind={isMaximized ? "restore" : "maximize"}
        label={t(
          isMaximized ? "desktop.windowControls.restore" : "desktop.windowControls.maximize",
        )}
        onPress={toggleMaximize}
        presentation={presentation}
      />
      <WindowControl
        kind="close"
        label={t("desktop.windowControls.close")}
        onPress={close}
        presentation={presentation}
      />
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  controls: {
    position: "absolute",
    top: 0,
    right: 0,
    zIndex: 3000,
    flexDirection: "row",
  },
  control: {
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
  },
  controlSurface: {
    alignItems: "center",
    justifyContent: "center",
  },
  fullControlSurface: {
    width: "100%",
    height: "100%",
  },
  circularControlSurface: {
    width: 24,
    height: 24,
    borderRadius: 12,
  },
  glyph: {
    flexShrink: 0,
  },
  controlHovered: {
    backgroundColor: theme.colors.interactionHighlight,
  },
  // The Wild OS frame's close red, so Ganger agrees with every other window.
  closeHovered: {
    backgroundColor: "#c4463f",
  },
  closePressed: {
    backgroundColor: "#a63a34",
  },
}));
