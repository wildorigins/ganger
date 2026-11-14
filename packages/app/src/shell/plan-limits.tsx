import { router } from "expo-router";
import { useCallback, useMemo, useRef, useState } from "react";
import { Modal, ScrollView, Text, View, useWindowDimensions } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import { PressHighlight } from "@/components/ui/press-highlight";
import { useLocalModelRuntimes } from "@/connections/use-local-model-runtimes";
import { useAgentInstall, type AgentInstall } from "@/connections/use-agent-install";
import { useQueryClient } from "@tanstack/react-query";
import { refreshReports } from "@/usage/queries";
import { formatPct } from "@/usage/format";
import { useUsageDisplay } from "@/usage/display";
import { useUsageHostId } from "@/usage/hosts";
import { useUsageHostReports } from "@/usage/queries";
import { WEIGHT_SEMIBOLD } from "@/shell/frame-type";
import {
  buildPlanLimitBlocks,
  summarizeHeaderLimit,
  type PlanLimitBlock,
  type PlanLimitLine,
} from "@/shell/plan-limits-model";
import { buildGangerSettingsRoute } from "@/shell/settings-sections";
import { ToneIcon } from "@/shell/shell-icons";
import { describePausePolicy } from "@/board/start-job";
import { useSettingsPages } from "@/settings-pages/use-settings-pages";

const POPOVER_WIDTH = 380;
// Board 19.9: the popover hangs 8 px under the trigger, its right edge 14 px inside the trigger's.
const POPOVER_GAP = 8;
const POPOVER_INSET = 14;

interface Anchor {
  top: number;
  right: number;
}

function useHeaderUsage(serverId: string | null) {
  const reports = useUsageHostReports({ serverId, shouldPoll: true });
  const { preferences } = useUsageDisplay(reports);
  const summary = useMemo(() => summarizeHeaderLimit(reports, preferences), [preferences, reports]);
  return { reports, summary };
}

/** "62% of Claude limit" in the title bar; it opens Plan limits. */
export function PlanLimitsTrigger() {
  const { t, i18n } = useTranslation();
  const serverId = useUsageHostId();
  const { reports, summary } = useHeaderUsage(serverId);
  const triggerRef = useRef<View>(null);
  const { width: windowWidth } = useWindowDimensions();
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const [hovered, setHovered] = useState(false);
  const handleHoverIn = useCallback(() => setHovered(true), []);
  const handleHoverOut = useCallback(() => setHovered(false), []);
  const open = useCallback(() => {
    triggerRef.current?.measureInWindow((x, y, width, height) => {
      setAnchor({
        top: y + height + POPOVER_GAP,
        right: Math.max(8, windowWidth - (x + width) + POPOVER_INSET),
      });
    });
  }, [windowWidth]);
  const close = useCallback(() => setAnchor(null), []);

  const label = summary
    ? t("shell.header.limit", {
        percent: formatPct(summary.percent, i18n.resolvedLanguage),
        source: summary.source,
      })
    : t("shell.header.planLimits");

  return (
    <>
      <PressHighlight
        ref={triggerRef}
        accessibilityRole="button"
        accessibilityLabel={t("shell.header.planLimits")}
        onPress={open}
        onHoverIn={handleHoverIn}
        onHoverOut={handleHoverOut}
        style={[styles.trigger, (hovered || anchor) && styles.triggerHovered]}
        testID="app-top-bar-limits"
      >
        <ToneIcon name="gauge" size={16} />
        <Text numberOfLines={1} style={styles.triggerLabel}>
          {label}
        </Text>
      </PressHighlight>
      {anchor ? (
        <Modal transparent visible onRequestClose={close} animationType="none">
          <PressHighlight
            accessibilityLabel={t("shell.limits.close")}
            style={styles.backdrop}
            onPress={close}
          />
          <View
            style={[styles.popover, { top: anchor.top, right: anchor.right }]}
            testID="plan-limits"
          >
            <PlanLimitsBody serverId={serverId} reports={reports} onClose={close} />
          </View>
        </Modal>
      ) : null}
    </>
  );
}

function PlanLimitsBody({
  serverId,
  reports,
  onClose,
}: {
  serverId: string | null;
  reports: ReturnType<typeof useHeaderUsage>["reports"];
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { runtimes } = useLocalModelRuntimes(serverId ?? "");
  const blocks = useMemo(
    () =>
      buildPlanLimitBlocks({
        reports,
        runtimes: runtimes ?? [],
        now: Date.now(),
        t,
        locale: i18n.resolvedLanguage,
      }),
    [i18n.resolvedLanguage, reports, runtimes, t],
  );
  const changeLimits = useCallback(() => {
    onClose();
    router.navigate(buildGangerSettingsRoute("permissions"));
  }, [onClose]);

  const agentInstall = useAgentInstall(serverId ?? "");
  const queryClient = useQueryClient();
  const { signIn } = agentInstall;
  // The agent's own sign-in, in a terminal, as on Connections; the limits load again after it.
  const signInAgain = useCallback(
    (provider: string) => {
      void signIn(provider).then(() =>
        serverId ? refreshReports(queryClient, serverId).catch(() => undefined) : undefined,
      );
    },
    [queryClient, serverId, signIn],
  );

  const jobDefaults = useSettingsPages(serverId ?? "").settings?.jobDefaults ?? null;
  const subtitle = jobDefaults
    ? describePausePolicy(jobDefaults, t, (percent) => formatPct(percent, i18n.resolvedLanguage))
    : t("shell.limits.subtitle");

  let empty: string | null = null;
  if (!serverId) empty = t("shell.limits.noHost");
  else if (blocks.length === 0) empty = t("shell.limits.none");

  return (
    <>
      <View style={styles.head}>
        <Text style={styles.headTitle}>{t("shell.header.planLimits")}</Text>
        <Text style={styles.headSubtitle}>{subtitle}</Text>
      </View>
      <ScrollView style={styles.blocks}>
        {blocks.map((block) => (
          <LimitBlock
            key={block.key}
            block={block}
            agentInstall={agentInstall}
            onSignIn={signInAgain}
          />
        ))}
        {empty ? (
          <View style={styles.block}>
            <Text style={styles.note}>{empty}</Text>
          </View>
        ) : null}
      </ScrollView>
      <View style={styles.foot}>
        <FootButton label={t("shell.limits.change")} onPress={changeLimits} />
      </View>
    </>
  );
}

function FootButton({
  label,
  onPress,
  testID,
}: {
  label: string;
  onPress: () => void;
  testID?: string;
}) {
  const [hovered, setHovered] = useState(false);
  const handleHoverIn = useCallback(() => setHovered(true), []);
  const handleHoverOut = useCallback(() => setHovered(false), []);
  return (
    <PressHighlight
      accessibilityRole="button"
      onPress={onPress}
      onHoverIn={handleHoverIn}
      onHoverOut={handleHoverOut}
      style={[styles.footButton, hovered && styles.footButtonHovered]}
      testID={testID}
    >
      <Text numberOfLines={1} style={styles.footButtonLabel}>
        {label}
      </Text>
    </PressHighlight>
  );
}

function LimitBlock({
  block,
  agentInstall,
  onSignIn,
}: {
  block: PlanLimitBlock;
  agentInstall: AgentInstall;
  onSignIn: (provider: string) => void;
}) {
  const { t } = useTranslation();
  const { signIn } = block;
  const handleSignIn = useCallback(() => {
    if (signIn) onSignIn(signIn);
  }, [onSignIn, signIn]);
  // Sign in opens a terminal on this PC, so it is offered only where the desktop app can.
  const canSignIn = signIn !== null && agentInstall.canInstall(signIn);
  const inTerminal = signIn !== null && agentInstall.busy === signIn;
  return (
    <View style={styles.block} testID="plan-limits-block">
      <View style={styles.blockHead}>
        <Text numberOfLines={1} style={styles.blockName}>
          {block.name}
        </Text>
        {block.plan ? (
          <Text numberOfLines={1} style={styles.blockPlan}>
            {block.plan}
          </Text>
        ) : null}
      </View>
      {block.lines.map((line) => (
        <LimitLine key={line.key} line={line} />
      ))}
      {block.note ? <Text style={styles.note}>{block.note}</Text> : null}
      {canSignIn ? (
        <View style={styles.blockActions}>
          {inTerminal ? (
            <Text numberOfLines={1} style={styles.note}>
              {t("connections.status.inTerminal")}
            </Text>
          ) : (
            <FootButton
              label={t("connections.agents.signIn")}
              onPress={handleSignIn}
              testID={`plan-limits-sign-in-${signIn}`}
            />
          )}
        </View>
      ) : null}
    </View>
  );
}

function LimitLine({ line }: { line: PlanLimitLine }) {
  const row = (
    <View style={styles.lineRow}>
      <Text numberOfLines={1} style={styles.lineLabel}>
        {line.label}
      </Text>
      <Text numberOfLines={1} style={styles.lineValue}>
        {line.value}
      </Text>
    </View>
  );
  if (line.kind === "amount") return row;
  return (
    <View style={styles.windowLine}>
      {row}
      <View style={styles.track}>
        <View
          style={[
            styles.fill,
            line.tone === "danger" && styles.fillDanger,
            { width: `${line.percent}%` },
          ]}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  trigger: {
    height: 32,
    flexShrink: 0,
    paddingHorizontal: 12,
    borderRadius: theme.borderRadius.lg,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  triggerHovered: {
    backgroundColor: theme.colors.surfaceSidebarHover,
  },
  triggerLabel: {
    fontSize: 12.5,
    color: theme.colors.foregroundSecondary,
    fontVariant: ["tabular-nums"],
  },
  backdrop: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  popover: {
    position: "absolute",
    width: POPOVER_WIDTH,
    maxHeight: 640,
    borderRadius: theme.borderRadius.xl,
    overflow: "hidden",
    backgroundColor: theme.colors.surfaceDialog,
    borderWidth: 1,
    borderColor: theme.colors.borderDialog,
    boxShadow: "0 30px 80px rgba(0,0,0,0.5)",
  },
  head: {
    paddingTop: 16,
    paddingHorizontal: 18,
    paddingBottom: 12,
    gap: 3,
  },
  headTitle: {
    fontSize: 15,
    fontWeight: WEIGHT_SEMIBOLD,
    color: theme.colors.foreground,
  },
  headSubtitle: {
    fontSize: 12.5,
    color: theme.colors.foregroundSecondary,
  },
  blocks: {
    flexGrow: 0,
  },
  block: {
    paddingVertical: 14,
    paddingHorizontal: 18,
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
    gap: 10,
  },
  blockHead: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 12,
  },
  blockName: {
    flexShrink: 1,
    fontSize: 13.5,
    fontWeight: WEIGHT_SEMIBOLD,
    color: theme.colors.foreground,
  },
  blockPlan: {
    flexShrink: 0,
    fontSize: 12.5,
    color: theme.colors.foregroundSecondary,
  },
  windowLine: {
    gap: 5,
  },
  lineRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 12,
  },
  lineLabel: {
    flexShrink: 1,
    fontSize: 12.5,
    color: theme.colors.foreground,
  },
  lineValue: {
    flexShrink: 0,
    fontSize: 12.5,
    color: theme.colors.foregroundSecondary,
    fontVariant: ["tabular-nums"],
  },
  track: {
    height: 6,
    borderRadius: 3,
    backgroundColor: theme.colors.surfaceSidebarHover,
    overflow: "hidden",
  },
  fill: {
    height: 6,
    borderRadius: 3,
    backgroundColor: theme.colors.accent,
  },
  fillDanger: {
    backgroundColor: theme.colors.statusDotDanger,
  },
  note: {
    fontSize: 12.5,
    color: theme.colors.foregroundSecondary,
  },
  // The button's own padding lines its label up with the text above.
  blockActions: {
    flexDirection: "row",
    marginLeft: -10,
  },
  foot: {
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 6,
  },
  footButton: {
    height: 28,
    paddingHorizontal: 10,
    borderRadius: theme.borderRadius.md,
    justifyContent: "center",
  },
  footButtonHovered: {
    backgroundColor: theme.colors.surfaceSidebarHover,
  },
  footButtonLabel: {
    fontSize: 12.5,
    color: theme.colors.accent,
  },
}));
