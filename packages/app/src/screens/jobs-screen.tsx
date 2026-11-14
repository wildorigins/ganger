import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import { CompactHeader } from "@/components/headers/compact-header";
import { useIsCompactFormFactor } from "@/constants/layout";

/** Board 19.12. */
export function JobsScreen() {
  const { t } = useTranslation();
  const isCompact = useIsCompactFormFactor();
  return (
    <View style={styles.root} testID="jobs-screen">
      {isCompact ? <CompactHeader navigation="menu" title={t("shell.pages.jobs")} /> : null}
      <View style={styles.page}>
        {isCompact ? null : (
          <Text style={styles.title} accessibilityRole="header">
            {t("shell.pages.jobs")}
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
