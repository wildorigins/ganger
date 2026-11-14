import { useCallback, useMemo } from "react";
import {
  Pressable,
  type GestureResponderEvent,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import Animated, {
  Easing,
  interpolateColor,
  useAnimatedStyle,
  useDerivedValue,
  withTiming,
} from "react-native-reanimated";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { switchGeometryForLayout, type SwitchGeometry } from "@/components/ui/control-geometry";
import { useContainedControlSize } from "@/components/ui/control-size";
import { useIsCompactFormFactor } from "@/constants/layout";
import type { Theme } from "@/styles/theme";

interface SwitchProps {
  value: boolean;
  onValueChange?: (value: boolean) => void;
  disabled?: boolean;
  accessibilityLabel?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

const TIMING = { duration: 180, easing: Easing.inOut(Easing.ease) };

interface SwitchTrackProps {
  value: boolean;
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
  geometry,
  trackOnColor,
  borderOffColor,
  thumbOffColor,
  thumbOnColor,
}: SwitchTrackProps) {
  const progress = useDerivedValue(() => withTiming(value ? 1 : 0, TIMING));

  const trackAnimatedStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(progress.value, [0, 1], [TRACK_OFF, trackOnColor]),
    borderColor: interpolateColor(progress.value, [0, 1], [borderOffColor, trackOnColor]),
  }));

  const { thumbTravel } = geometry;
  const slotAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: progress.value * thumbTravel }],
  }));
  const thumbAnimatedStyle = useAnimatedStyle(() => ({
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
  // The slot is the on thumb's size and slides; the thumb inside it is smaller while off.
  const slotStyle = useMemo(() => {
    const inset = (geometry.trackHeight - geometry.thumbSize) / 2 - TRACK_BORDER;
    return [
      styles.thumbSlot,
      { left: inset, top: inset, width: geometry.thumbSize, height: geometry.thumbSize },
      slotAnimatedStyle,
    ];
  }, [geometry, slotAnimatedStyle]);
  const thumbStyle = useMemo(() => {
    const size = value ? geometry.thumbSize : geometry.thumbSize - 2;
    return [{ width: size, height: size, borderRadius: size / 2 }, thumbAnimatedStyle];
  }, [geometry.thumbSize, thumbAnimatedStyle, value]);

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
      disabled={disabled}
      hitSlop={8}
      accessibilityRole="switch"
      accessibilityState={accessibilityState}
      accessibilityLabel={accessibilityLabel}
      aria-checked={value}
      testID={testID}
      style={pressableStyle}
    >
      <ThemedSwitchTrack value={value} geometry={geometry} />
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
      alignItems: "center",
      justifyContent: "center",
    },
    disabled: {
      opacity: theme.opacity[50],
    },
  };
});
