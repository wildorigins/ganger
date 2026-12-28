import { useCallback, type ReactNode } from "react";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { PressHighlight } from "@/components/ui/press-highlight";
import { LetterTile, PillButton, StatusLine, type StatusTone } from "@/connections/page-parts";
import { useIsCompactFormFactor } from "@/constants/layout";
import { WEIGHT_MEDIUM } from "@/shell/frame-type";

/** One MCP server: what it is, where it comes from, how it is, and its switch (board 19.31). */
export function McpServerRow({
  first,
  title,
  subtitle,
  detail,
  origin,
  tone,
  status,
  actionLabel,
  onAction,
  actionDisabled,
  actionTestID,
  onPress,
  pressLabel,
  children,
  testID,
}: {
  first: boolean;
  title: string;
  subtitle: string;
  /** What went wrong, under the rest and in full. */
  detail?: string | null;
  origin: string;
  tone: StatusTone;
  status: string;
  actionLabel?: string;
  onAction?: () => void;
  actionDisabled?: boolean;
  actionTestID?: string;
  onPress?: () => void;
  pressLabel?: string;
  children: ReactNode;
  testID?: string;
}) {
  // A phone has no room for columns, so the status goes under the name.
  const isCompact = useIsCompactFormFactor();
  const rowStyle = useCallback(
    ({ hovered }: { hovered?: boolean }) => [
      styles.row,
      first ? null : styles.divider,
      hovered ? styles.hovered : null,
    ],
    [first],
  );
  const content = (
    <>
      <LetterTile letter={title.charAt(0).toUpperCase()} />
      <View style={styles.text}>
        <Text style={styles.title} numberOfLines={1}>
          {title}
        </Text>
        <Text style={styles.subtitle} numberOfLines={1}>
          {subtitle}
        </Text>
        {isCompact ? <StatusLine tone={tone} label={status} /> : null}
        {detail ? (
          <Text style={styles.detail} numberOfLines={3} selectable>
            {detail}
          </Text>
        ) : null}
      </View>
      {isCompact ? null : (
        <>
          <View style={styles.origin}>
            <View style={styles.chip}>
              <Text style={styles.chipLabel} numberOfLines={1}>
                {origin}
              </Text>
            </View>
          </View>
          <View style={styles.status}>
            <StatusLine tone={tone} label={status} />
          </View>
        </>
      )}
      <View style={isCompact ? null : styles.action}>
        {actionLabel && onAction ? (
          <PillButton
            label={actionLabel}
            onPress={onAction}
            disabled={actionDisabled}
            testID={actionTestID}
          />
        ) : null}
      </View>
      {children}
    </>
  );
  // A row that does nothing itself is not a disabled button: that would disable its switch too
  // for a screen reader.
  if (!onPress) {
    return (
      <View style={first ? styles.row : [styles.row, styles.divider]} testID={testID}>
        {content}
      </View>
    );
  }
  return (
    <PressHighlight
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={pressLabel}
      style={rowStyle}
      testID={testID}
    >
      {content}
    </PressHighlight>
  );
}

const styles = StyleSheet.create((theme) => ({
  row: {
    minHeight: 58,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  divider: {
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
  },
  hovered: {
    backgroundColor: theme.colors.surfaceCardHover,
  },
  text: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  title: {
    color: theme.colors.foreground,
    fontSize: 14 * theme.textScale,
    fontWeight: WEIGHT_MEDIUM,
  },
  subtitle: {
    color: theme.colors.foregroundSecondary,
    fontSize: 12.5 * theme.textScale,
  },
  detail: {
    color: theme.colors.statusDanger,
    fontSize: 12 * theme.textScale,
  },
  origin: {
    width: 150,
    flexDirection: "row",
  },
  chip: {
    height: 22,
    paddingHorizontal: 8,
    borderRadius: 6,
    backgroundColor: theme.colors.border,
    justifyContent: "center",
  },
  chipLabel: {
    color: theme.colors.foregroundSecondary,
    fontSize: 11.5 * theme.textScale,
  },
  status: {
    width: 250,
  },
  action: {
    minWidth: 92,
    alignItems: "flex-end",
  },
}));
