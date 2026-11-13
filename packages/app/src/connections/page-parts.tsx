import type { ComponentType, ReactNode } from "react";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { Button } from "@/components/ui/button";
import { useIsCompactFormFactor } from "@/constants/layout";

/** The title block at the top of a Ganger page such as Connections or Network. */
export function PageHeading({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle: string;
  action?: RowAction & { icon?: ComponentType<{ color: string; size: number }> };
}) {
  // On compact the back header already carries the title.
  const isCompact = useIsCompactFormFactor();
  return (
    <View style={styles.heading}>
      <View style={styles.headingText}>
        {isCompact ? null : (
          <Text style={styles.pageTitle} accessibilityRole="header">
            {title}
          </Text>
        )}
        <Text style={styles.pageSubtitle}>{subtitle}</Text>
      </View>
      {action ? (
        <Button
          variant="default"
          leftIcon={action.icon ?? null}
          onPress={action.onPress}
          testID={action.testID}
        >
          {action.label}
        </Button>
      ) : null}
    </View>
  );
}

/** A titled group of rows inside a page. */
export function PageSection({
  title,
  subtitle,
  children,
  testID,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
  testID?: string;
}) {
  return (
    <View style={styles.section} testID={testID}>
      <View style={styles.headingText}>
        <Text style={styles.sectionTitle} accessibilityRole="header">
          {title}
        </Text>
        <Text style={styles.sectionSubtitle}>{subtitle}</Text>
      </View>
      <View style={styles.card}>{children}</View>
    </View>
  );
}

/** A card with an optional title and hint above its content. */
export function PagePanel({
  title,
  hint,
  action,
  children,
  testID,
}: {
  title?: string;
  hint?: string;
  action?: (RowAction & { icon?: ComponentType<{ color: string; size: number }> }) | null;
  children: ReactNode;
  testID?: string;
}) {
  return (
    <View style={styles.card} testID={testID}>
      {title ? (
        <View style={styles.panelHeader}>
          <View style={styles.headingText}>
            <Text style={styles.panelTitle} accessibilityRole="header">
              {title}
            </Text>
            {hint ? <Text style={styles.sectionSubtitle}>{hint}</Text> : null}
          </View>
          {action ? (
            <Button
              variant="outline"
              size="sm"
              leftIcon={action.icon ?? null}
              onPress={action.onPress}
              testID={action.testID}
            >
              {action.label}
            </Button>
          ) : null}
        </View>
      ) : null}
      {children}
    </View>
  );
}

export type StatusTone = "success" | "warning" | "danger" | "muted";

export function StatusLine({ tone, label }: { tone: StatusTone; label: string }) {
  return (
    <View style={styles.status}>
      <View style={DOT_STYLES[tone]} />
      <Text style={styles.statusLabel} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

export interface RowAction {
  label: string;
  onPress: () => void;
  testID?: string;
}

/** One row of a list card: a lettered tile, two lines of text, a status and an action. */
export function ListRow({
  letter,
  title,
  subtitle,
  status,
  action,
  first,
  testID,
}: {
  letter: string;
  title: string;
  subtitle: string;
  status?: { tone: StatusTone; label: string };
  action?: RowAction | null;
  first: boolean;
  testID?: string;
}) {
  return (
    <View style={first ? styles.row : styles.rowWithBorder} testID={testID}>
      <View style={styles.tile}>
        <TileLetter letter={letter} />
      </View>
      <View style={styles.rowText}>
        <Text style={styles.rowTitle} numberOfLines={1}>
          {title}
        </Text>
        <Text style={styles.rowSubtitle} numberOfLines={1}>
          {subtitle}
        </Text>
      </View>
      {status ? (
        <View style={styles.rowStatus}>
          <StatusLine tone={status.tone} label={status.label} />
        </View>
      ) : null}
      <View style={styles.rowAction}>
        {action ? (
          <Button variant="outline" size="sm" onPress={action.onPress} testID={action.testID}>
            {action.label}
          </Button>
        ) : null}
      </View>
    </View>
  );
}

function TileLetter({ letter }: { letter: string }) {
  return <Text style={styles.tileLetter}>{letter}</Text>;
}

const styles = StyleSheet.create((theme) => ({
  heading: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    gap: theme.spacing[4],
  },
  headingText: {
    flex: 1,
    minWidth: 0,
    gap: theme.spacing[1],
  },
  pageTitle: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize["4xl"],
    fontWeight: theme.fontWeight.semibold,
    letterSpacing: -0.4,
  },
  pageSubtitle: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
  },
  section: {
    gap: theme.spacing[2],
  },
  sectionTitle: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.xl,
    fontWeight: theme.fontWeight.semibold,
  },
  sectionSubtitle: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  card: {
    backgroundColor: theme.colors.surface1,
    borderRadius: theme.borderRadius.xl,
    borderWidth: 1,
    borderColor: theme.colors.border,
    overflow: "hidden",
  },
  panelHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: theme.spacing[3],
    paddingHorizontal: theme.spacing[4],
    paddingTop: theme.spacing[3.5],
    paddingBottom: theme.spacing[2],
  },
  panelTitle: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.lg,
    fontWeight: theme.fontWeight.semibold,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
    minHeight: 54,
    paddingHorizontal: theme.spacing[4],
    paddingVertical: theme.spacing[2],
  },
  rowWithBorder: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
    minHeight: 54,
    paddingHorizontal: theme.spacing[4],
    paddingVertical: theme.spacing[2],
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
  },
  tile: {
    width: 32,
    height: 32,
    borderRadius: theme.borderRadius.lg,
    backgroundColor: theme.colors.surface3,
    alignItems: "center",
    justifyContent: "center",
  },
  tileLetter: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.semibold,
  },
  rowText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  rowTitle: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.medium,
  },
  rowSubtitle: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  rowStatus: {
    width: 130,
  },
  rowAction: {
    minWidth: 76,
    alignItems: "flex-end",
  },
  status: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1.5],
  },
  statusLabel: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  dotSuccess: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: theme.colors.statusDotSuccess,
  },
  dotWarning: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: theme.colors.statusDotWarning,
  },
  dotDanger: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: theme.colors.statusDotDanger,
  },
  dotMuted: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: theme.colors.foregroundExtraMuted,
  },
}));

const DOT_STYLES = {
  get success() {
    return styles.dotSuccess;
  },
  get warning() {
    return styles.dotWarning;
  },
  get danger() {
    return styles.dotDanger;
  },
  get muted() {
    return styles.dotMuted;
  },
};
