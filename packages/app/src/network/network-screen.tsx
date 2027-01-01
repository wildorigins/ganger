import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { ShieldCheck } from "lucide-react-native";
import { useIsCompactFormFactor } from "@/constants/layout";
import { PageHeading, PagePanel } from "@/connections/page-parts";
import { WEIGHT_SEMIBOLD } from "@/shell/frame-type";
import { AllowedPanel, BlockedPanel } from "./egress-panels";
import { useEgress } from "./use-egress";

const ThemedShieldCheck = withUnistyles(ShieldCheck, (theme) => ({
  color: theme.colors.statusDotSuccess,
}));

export function NetworkScreen({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const isCompact = useIsCompactFormFactor();
  const egress = useEgress(serverId);
  const enforced = egress.egress?.enforcement.enforced === true;

  return (
    <View style={styles.page} testID="network-screen">
      <PageHeading
        title={t("network.title")}
        subtitle={enforced ? t("network.subtitle") : t("network.subtitleNotEnforced")}
      />
      {egress.egress && !enforced ? (
        <View style={styles.notice} testID="network-not-enforced">
          <Text style={styles.noticeTitle}>{t("network.notEnforced.title")}</Text>
          <Text style={styles.optionHint}>{egress.egress.enforcement.reason}</Text>
        </View>
      ) : null}
      <View style={isCompact ? styles.columnsCompact : styles.columns}>
        <View style={styles.mainColumn}>
          <AllowedPanel controls={egress} />
          <BlockedPanel controls={egress} />
        </View>
        <View style={isCompact ? styles.sideColumnCompact : styles.sideColumn}>
          <SendsNothingPanel />
        </View>
      </View>
    </View>
  );
}

function SendsNothingPanel() {
  const { t } = useTranslation();
  return (
    <PagePanel testID="network-sends-nothing">
      <View style={styles.sendsNothing}>
        <ThemedShieldCheck size={20} strokeWidth={2} />
        <View style={styles.sendsNothingText}>
          <Text style={styles.panelTitle}>{t("network.sendsNothing.title")}</Text>
          <Text style={styles.sendsNothingBody}>{t("network.sendsNothing.body")}</Text>
        </View>
      </View>
    </PagePanel>
  );
}

const styles = StyleSheet.create((theme) => ({
  page: {
    gap: 18,
  },
  notice: {
    gap: theme.spacing[1],
    padding: theme.spacing[4],
    borderRadius: theme.borderRadius.xl,
    borderWidth: 1,
    borderColor: theme.colors.statusDotWarning,
    backgroundColor: theme.colors.surface1,
  },
  noticeTitle: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.semibold,
  },
  columns: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 18,
  },
  columnsCompact: {
    flexDirection: "column",
    gap: 18,
  },
  mainColumn: {
    flex: 1.35,
    minWidth: 0,
    gap: 18,
  },
  sideColumn: {
    flex: 1,
    minWidth: 0,
    gap: 18,
  },
  sideColumnCompact: {
    gap: 18,
  },
  optionHint: {
    color: theme.colors.foregroundSecondary,
    fontSize: 12 * theme.textScale,
  },
  sendsNothing: {
    flexDirection: "row",
    gap: 12,
    paddingVertical: 16,
    paddingHorizontal: 18,
  },
  sendsNothingText: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  panelTitle: {
    color: theme.colors.foreground,
    fontSize: 15 * theme.textScale,
    fontWeight: WEIGHT_SEMIBOLD,
  },
  sendsNothingBody: {
    color: theme.colors.foregroundSecondary,
    fontSize: 12.5 * theme.textScale,
    lineHeight: 18.75,
  },
}));
