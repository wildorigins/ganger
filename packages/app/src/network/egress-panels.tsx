import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { Ban, GitBranch, Globe, Plus, ShieldAlert, ShieldCheck } from "lucide-react-native";
import type { EgressStatePayload } from "@ganger/protocol/messages";
import { AdaptiveTextInput } from "@/components/adaptive-text-input";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { PagePanel } from "@/connections/page-parts";
import { formatTime, groupBlocked, summarizeEgress, type BlockedHostView } from "./egress-view";
import { useEgress, type EgressControls } from "./use-egress";

const ThemedGlobe = withUnistyles(Globe, (theme) => ({ color: theme.colors.foregroundMuted }));
const ThemedGitBranch = withUnistyles(GitBranch, (theme) => ({
  color: theme.colors.foregroundMuted,
}));
const ThemedBan = withUnistyles(Ban, (theme) => ({ color: theme.colors.statusDotDanger }));
const ThemedShieldCheck = withUnistyles(ShieldCheck, (theme) => ({
  color: theme.colors.statusDotSuccess,
}));
const ThemedShieldAlert = withUnistyles(ShieldAlert, (theme) => ({
  color: theme.colors.statusDotWarning,
}));

type AllowedEntry = EgressStatePayload["allowed"][number];

export function AllowedPanel({ controls }: { controls: EgressControls }) {
  const { t } = useTranslation();
  const { egress } = controls;
  const [adding, setAdding] = useState(false);
  const stopAdding = useCallback(() => setAdding(false), []);
  const enforced = egress?.enforcement.enforced === true;
  const addAction = useMemo(
    () =>
      adding
        ? null
        : {
            label: t("network.allowed.add"),
            icon: Plus,
            onPress: () => setAdding(true),
            testID: "network-add-address",
          },
    [adding, t],
  );

  return (
    <PagePanel
      title={t("network.allowed.title")}
      hint={enforced ? t("network.allowed.hint") : t("network.allowed.hintNotEnforced")}
      action={addAction}
      testID="network-allowed"
    >
      {egress?.enforcement.uncovered?.length ? (
        <Text style={styles.note}>
          {t("network.allowed.uncovered", { agents: egress.enforcement.uncovered.join(", ") })}
        </Text>
      ) : null}
      {adding ? (
        <View style={styles.headerAction}>
          <AddAddressRow controls={controls} onDone={stopAdding} />
        </View>
      ) : null}
      {egress ? (
        egress.allowed.map((entry) => (
          <AllowedRow
            key={entry.host}
            entry={entry}
            busy={controls.pendingHost === entry.host}
            onToggle={controls.setHost}
          />
        ))
      ) : (
        <Text style={styles.empty}>
          {controls.loadError ??
            (controls.supported ? t("network.devices.loading") : t("network.devices.updateHost"))}
        </Text>
      )}
      {controls.changeError ? <Text style={styles.error}>{controls.changeError}</Text> : null}
    </PagePanel>
  );
}

function AllowedRow({
  entry,
  busy,
  onToggle,
}: {
  entry: AllowedEntry;
  busy: boolean;
  onToggle: (host: string, enabled: boolean) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const handleChange = useCallback(
    (enabled: boolean) => void onToggle(entry.host, enabled),
    [entry.host, onToggle],
  );
  const Icon = entry.host === "github.com" ? ThemedGitBranch : ThemedGlobe;
  return (
    <View style={styles.row} testID={`network-allowed-${entry.host}`}>
      <Icon size={17} strokeWidth={2} />
      <View style={styles.rowText}>
        <Text style={styles.host} numberOfLines={1}>
          {entry.host}
        </Text>
        <Text style={styles.rowHint} numberOfLines={1}>
          {entry.reason || t("network.allowed.addedByYou")}
        </Text>
      </View>
      <Text style={styles.count}>{t("network.allowed.today", { count: entry.today })}</Text>
      <Switch
        value={entry.enabled}
        onValueChange={handleChange}
        disabled={busy}
        accessibilityLabel={t("network.allowed.toggle", { host: entry.host })}
      />
    </View>
  );
}

function AddAddressRow({ controls, onDone }: { controls: EgressControls; onDone: () => void }) {
  const { t } = useTranslation();
  const [host, setHost] = useState("");
  const handleAdd = useCallback(async () => {
    if (await controls.setHost(host.trim(), true)) onDone();
  }, [controls, host, onDone]);
  const handleAddPress = useCallback(() => void handleAdd(), [handleAdd]);
  return (
    <View style={styles.addRow}>
      <AdaptiveTextInput
        initialValue=""
        onChangeText={setHost}
        placeholder="api.example.com"
        autoCapitalize="none"
        autoCorrect={false}
        autoFocus
        style={styles.input}
        accessibilityLabel={t("network.allowed.add")}
        testID="network-add-address-input"
      />
      <Button variant="secondary" size="sm" onPress={onDone}>
        {t("connections.dialog.cancel")}
      </Button>
      <Button
        variant="default"
        size="sm"
        onPress={handleAddPress}
        disabled={host.trim().length === 0 || controls.pendingHost !== null}
        testID="network-add-address-save"
      >
        {t("network.allowed.allow")}
      </Button>
    </View>
  );
}

export function BlockedPanel({ controls }: { controls: EgressControls }) {
  const { t } = useTranslation();
  const blocked = useMemo(
    () => (controls.egress ? groupBlocked(controls.egress.blocked) : []),
    [controls.egress],
  );
  const enforced = controls.egress?.enforcement.enforced === true;
  return (
    <PagePanel
      title={t("network.blocked.title")}
      hint={enforced ? t("network.blocked.hint") : t("network.blocked.hintNotEnforced")}
      testID="network-blocked"
    >
      {blocked.length === 0 ? (
        <Text style={styles.empty}>{t("network.blocked.none")}</Text>
      ) : (
        blocked.map((entry) => (
          <BlockedRow
            key={entry.host}
            entry={entry}
            busy={controls.pendingHost === entry.host}
            onAllow={controls.setHost}
          />
        ))
      )}
    </PagePanel>
  );
}

function BlockedRow({
  entry,
  busy,
  onAllow,
}: {
  entry: BlockedHostView;
  busy: boolean;
  onAllow: (host: string, enabled: boolean) => Promise<boolean>;
}) {
  const { t, i18n } = useTranslation();
  const handleAllow = useCallback(() => void onAllow(entry.host, true), [entry.host, onAllow]);
  const time = formatTime(entry.lastAt, i18n.language);
  let who = t("network.blocked.unknown", { time });
  if (entry.agentTitle) who = t("network.blocked.byJob", { job: entry.agentTitle, time });
  else if (entry.fromTerminal) who = t("network.blocked.byTerminal", { time });
  return (
    <View style={styles.row} testID={`network-blocked-${entry.host}`}>
      <ThemedBan size={17} strokeWidth={2} />
      <View style={styles.rowText}>
        <Text style={styles.host} numberOfLines={1}>
          {entry.host}
        </Text>
        <Text style={styles.rowHint} numberOfLines={2}>
          {who}
        </Text>
      </View>
      <Text style={styles.countNarrow}>{t("network.blocked.times", { count: entry.count })}</Text>
      <Button variant="ghost" size="sm" onPress={handleAllow} disabled={busy}>
        {t("network.allowed.allow")}
      </Button>
    </View>
  );
}

/**
 * The small Network card for the app's sidebar, from real counts. It says
 * "locked down" only when this system keeps agents to the list.
 */
export function NetworkSummaryCard({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const { egress } = useEgress(serverId);
  if (!egress) return null;
  const summary = summarizeEgress(egress);
  const locked = summary.kind === "locked";
  const allowed = locked ? summary.allowedHosts.join(", ") : "";
  let body: string;
  if (!locked) body = t("network.summary.notEnforced", { count: summary.blockedToday });
  else if (allowed) {
    body = t("network.summary.locked", { hosts: allowed, count: summary.blockedToday });
  } else body = t("network.summary.lockedNothing", { count: summary.blockedToday });
  return (
    <View style={styles.summary} testID="network-summary-card">
      {locked ? (
        <ThemedShieldCheck size={18} strokeWidth={2} />
      ) : (
        <ThemedShieldAlert size={18} strokeWidth={2} />
      )}
      <View style={styles.rowText}>
        <Text style={styles.summaryTitle}>
          {locked ? t("network.summary.lockedTitle") : t("network.summary.notEnforcedTitle")}
        </Text>
        <Text style={styles.summaryBody}>{body}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  headerAction: {
    paddingHorizontal: theme.spacing[4],
    paddingBottom: theme.spacing[3],
    alignItems: "flex-start",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
    minHeight: 52,
    paddingHorizontal: theme.spacing[4],
    paddingVertical: theme.spacing[2],
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
  },
  rowText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  host: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.medium,
    fontFamily: theme.fontFamily.mono,
  },
  rowHint: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  count: {
    width: 96,
    textAlign: "right",
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    fontVariant: ["tabular-nums"],
  },
  countNarrow: {
    width: 64,
    textAlign: "right",
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  empty: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    paddingHorizontal: theme.spacing[4],
    paddingVertical: theme.spacing[3],
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
  },
  note: {
    color: theme.colors.statusDotWarning,
    fontSize: theme.fontSize.sm,
    paddingHorizontal: theme.spacing[4],
    paddingBottom: theme.spacing[3],
  },
  error: {
    color: theme.colors.statusDanger,
    fontSize: theme.fontSize.sm,
    paddingHorizontal: theme.spacing[4],
    paddingBottom: theme.spacing[3],
  },
  addRow: {
    alignSelf: "stretch",
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  input: {
    flex: 1,
    minWidth: 0,
    backgroundColor: theme.colors.surface2,
    borderRadius: theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: theme.colors.border,
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[1.5],
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
    fontFamily: theme.fontFamily.mono,
  },
  summary: {
    flexDirection: "row",
    gap: theme.spacing[2],
    padding: theme.spacing[3.5],
    borderRadius: theme.borderRadius.xl,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  summaryTitle: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.semibold,
  },
  summaryBody: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    lineHeight: 17,
  },
}));
