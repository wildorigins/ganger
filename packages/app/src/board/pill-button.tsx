import { useCallback, useState } from "react";
import { Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { PressHighlight } from "@/components/ui/press-highlight";
import type { Theme } from "@/styles/theme";
import { JobIcon, type JobIconName } from "@/board/job-icons";

type PillVariant = "primary" | "outline";

const PADDING: Record<number, number> = { 28: 14, 30: 12, 32: 16 };

const ThemedSpinner = withUnistyles(LoadingSpinner, (theme: Theme) => ({
  color: theme.colors.foregroundSecondary,
}));

/**
 * The round-ended buttons of the job boards: a filled accent one for the main action and
 * outlined ones beside it. Labels stay on one line.
 */
export function PillButton({
  label,
  onPress,
  variant = "outline",
  height = 30,
  icon,
  busy = false,
  disabled = false,
  testID,
}: {
  label: string;
  onPress: () => void;
  variant?: PillVariant;
  height?: 28 | 30 | 32;
  icon?: JobIconName;
  busy?: boolean;
  disabled?: boolean;
  testID?: string;
}) {
  const [hovered, setHovered] = useState(false);
  const hoverIn = useCallback(() => setHovered(true), []);
  const hoverOut = useCallback(() => setHovered(false), []);
  return (
    <PressHighlight
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      onHoverIn={hoverIn}
      onHoverOut={hoverOut}
      disabled={disabled || busy}
      style={[
        styles.pill(height),
        variant === "primary" ? styles.primary : styles.outline,
        hovered && variant === "outline" && styles.outlineHovered,
        (disabled || busy) && styles.disabled,
      ]}
      testID={testID}
    >
      {busy ? <ThemedSpinner size="small" /> : null}
      {!busy && icon ? (
        <View>
          <JobIcon name={icon} size={14} tone={variant === "primary" ? "onAccent" : "foreground"} />
        </View>
      ) : null}
      <Text
        numberOfLines={1}
        style={[styles.label(height), variant === "primary" ? styles.primaryLabel : null]}
      >
        {label}
      </Text>
    </PressHighlight>
  );
}

const styles = StyleSheet.create((theme) => ({
  pill: (height: number) => ({
    height,
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: PADDING[height] ?? 12,
    borderRadius: height / 2,
  }),
  primary: {
    backgroundColor: theme.colors.accent,
  },
  outline: {
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  outlineHovered: {
    backgroundColor: theme.colors.surfaceCardHover,
  },
  disabled: {
    opacity: 0.6,
  },
  label: (height: number) => ({
    fontSize: height === 32 ? 13 : 12.5,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
  }),
  primaryLabel: {
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.accentForeground,
  },
}));
