import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import { CompactHeader } from "@/components/headers/compact-header";
import { useIsCompactFormFactor } from "@/constants/layout";

/**
 * How many templates there are, shown beside Templates in the rail. Null hides the count, which
 * stays the case until templates are stored somewhere.
 */
export function useTemplateCount(): number | null {
  return null;
}

/** Board 19.13. */
export function TemplatesScreen() {
  const { t } = useTranslation();
  const isCompact = useIsCompactFormFactor();
  return (
    <View style={styles.root} testID="templates-screen">
      {isCompact ? <CompactHeader navigation="menu" title={t("shell.pages.templates")} /> : null}
      <View style={styles.page}>
        {isCompact ? null : (
          <Text style={styles.title} accessibilityRole="header">
            {t("shell.pages.templates")}
          </Text>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  root: {
    flex: 1,
    minWidth: 0,
    backgroundColor: theme.colors.surface0,
  },
  page: {
    flex: 1,
    paddingTop: 24,
    paddingHorizontal: 36,
    gap: 18,
  },
  title: {
    fontSize: 26,
    fontWeight: theme.fontWeight.semibold,
    letterSpacing: -0.39,
    color: theme.colors.foreground,
  },
}));
