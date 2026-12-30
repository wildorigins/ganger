import { useCallback, useMemo, useState } from "react";
import {
  Pressable,
  type GestureResponderEvent,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import Animated, {
  interpolateColor,
  useAnimatedStyle,
  useDerivedValue,
  withSpring,
} from "react-native-reanimated";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { switchGeometryForLayout, type SwitchGeometry } from "@/components/ui/control-geometry";
import { useContainedControlSize } from "@/components/ui/control-size";
import { useIsCompactFormFactor } from "@/constants/layout";
import { useMotionReduced } from "@/motion/reduced-motion";
import { springConfig, SPRINGS } from "@/motion/springs";
import type { Theme } from "@/styles/theme";

interface SwitchProps {
  value: boolean;
  onValueChange?: (value: boolean) => void;
  disabled?: boolean;
  accessibilityLabel?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

const SLIDE = springConfig(SPRINGS.switchSlide);
const KNOB = springConfig(SPRINGS.switchKnob);
const STRETCH = springConfig(SPRINGS.switchStretch);
/** A held knob reaches this much further towards the other side. */
const HELD_STRETCH = 5;

interface SwitchTrackProps {
  value: boolean;
  hovered: boolean;
  held: boolean;
  geometry: SwitchGeometry;
  trackOnColor: string;
  borderOffColor: string;
  thumbOffColor: string;
  thumbOnColor: string;
}

// Wild OS switches: an outline with a small thumb when off, filled with the accent when on.
const TRACK_BORDER = 1.5;
const TRACK_OFF = "rgba(0,0,0,0)";

function SwitchTrack({
  value,
  hovered,
  held,
  geometry,
  trackOnColor,
  borderOffColor,
  thumbOffColor,
  thumbOnColor,
}: SwitchTrackProps) {
  const still = useMotionReduced();
  const progress = useDerivedValue(() => {
    const to = value ? 1 : 0;
    return still ? to : withSpring(to, SLIDE);
  });
  // The knob is smaller while off, and fills its place when it is on, pointed at or held.
  const knob = useDerivedValue(() => {
    const to = value || hovered || held ? geometry.thumbSize : geometry.thumbSize - 2;
    return still ? to : withSpring(to, KNOB);
  });
  const stretch = useDerivedValue(() => {
    const to = held ? HELD_STRETCH : 0;
    return still ? to : withSpring(to, STRETCH);
  });

  const trackAnimatedStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(progress.value, [0, 1], [TRACK_OFF, trackOnColor]),
    borderColor: interpolateColor(progress.value, [0, 1], [borderOffColor, trackOnColor]),
  }));

  const { thumbTravel } = geometry;
  const slotAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: progress.value * (thumbTravel - stretch.value) }],
  }));
  const thumbAnimatedStyle = useAnimatedStyle(() => ({
    width: knob.value + stretch.value,
    height: knob.value,
    borderRadius: knob.value / 2,
    left: (geometry.thumbSize - knob.value) / 2,
    top: (geometry.thumbSize - knob.value) / 2,
    backgroundColor: interpolateColor(progress.value, [0, 1], [thumbOffColor, thumbOnColor]),
  }));

  const trackSize = useMemo(
    () => ({
      width: geometry.trackWidth,
      height: geometry.trackHeight,
      borderRadius: geometry.trackHeight / 2,
      borderWidth: TRACK_BORDER,
    }),
    [geometry],
  );
  // The slot is the on thumb's size and slides; the thumb is drawn inside it.
  const slotStyle = useMemo(() => {
    const inset = (geometry.trackHeight - geometry.thumbSize) / 2 - TRACK_BORDER;
    return [
      styles.thumbSlot,
      { left: inset, top: inset, width: geometry.thumbSize, height: geometry.thumbSize },
      slotAnimatedStyle,
    ];
  }, [geometry, slotAnimatedStyle]);
  const thumbStyle = useMemo(() => [styles.thumb, thumbAnimatedStyle], [thumbAnimatedStyle]);

  return (
    <Animated.View style={[trackSize, trackAnimatedStyle]}>
      <Animated.View style={slotStyle}>
        <Animated.View style={thumbStyle} />
      </Animated.View>
    </Animated.View>
  );
}

const ThemedSwitchTrack = withUnistyles(SwitchTrack, (theme: Theme) => ({
  trackOnColor: theme.colors.accent,
  borderOffColor: theme.colors.foregroundMuted,
  thumbOffColor: theme.colors.foregroundSecondary,
  thumbOnColor: theme.colors.accentForeground,
}));

export function Switch({
  value,
  onValueChange,
  disabled = false,
  accessibilityLabel,
  testID,
  style,
}: SwitchProps) {
  const handlePress = useCallback(
    (event: GestureResponderEvent) => {
      event.stopPropagation();
      if (disabled) return;
      onValueChange?.(!value);
    },
    [disabled, onValueChange, value],
  );

  const [hovered, setHovered] = useState(false);
  const [held, setHeld] = useState(false);
  const hoverIn = useCallback(() => setHovered(true), []);
  const hoverOut = useCallback(() => setHovered(false), []);
  const pressIn = useCallback(() => setHeld(true), []);
  const pressOut = useCallback(() => setHeld(false), []);

  const size = useContainedControlSize() ?? "md";
  const isCompact = useIsCompactFormFactor();
  const geometry = useMemo(() => switchGeometryForLayout(size, isCompact), [size, isCompact]);

  const accessibilityState = useMemo(() => ({ checked: value, disabled }), [value, disabled]);
  const pressableStyle = useMemo(
    () => [
      styles.switchControl,
      { minHeight: geometry.reservedHeight },
      disabled ? styles.disabled : null,
      style,
    ],
    [disabled, geometry.reservedHeight, style],
  );

  return (
    <Pressable
      onPress={handlePress}
      onHoverIn={hoverIn}
      onHoverOut={hoverOut}
      onPressIn={pressIn}
      onPressOut={pressOut}
      disabled={disabled}
      hitSlop={8}
      accessibilityRole="switch"
      accessibilityState={accessibilityState}
      accessibilityLabel={accessibilityLabel}
      aria-checked={value}
      testID={testID}
      style={pressableStyle}
    >
      <ThemedSwitchTrack value={value} hovered={hovered} held={held} geometry={geometry} />
    </Pressable>
  );
}

const styles = StyleSheet.create((theme) => {
  return {
    switchControl: {
      justifyContent: "center",
    },
    thumbSlot: {
      position: "absolute",
    },
    thumb: {
      position: "absolute",
    },
    disabled: {
      opacity: theme.opacity[50],
    },
  };
});
