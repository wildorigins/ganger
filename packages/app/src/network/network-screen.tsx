import { useCallback, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { ShieldCheck } from "lucide-react-native";
import type { DeviceAccessMode, DeviceAccessStatePayload } from "@ganger/protocol/messages";
import { useIsCompactFormFactor } from "@/constants/layout";
import { Button } from "@/components/ui/button";
import { PressHighlight } from "@/components/ui/press-highlight";
import { AdaptiveTextInput } from "@/components/adaptive-text-input";
import { PairDeviceSection } from "@/desktop/components/pair-device-section";
import { PageHeading, PagePanel } from "@/connections/page-parts";
import { useDeviceAccess, type DeviceAccessControls } from "./use-device-access";
import { AllowedPanel, BlockedPanel } from "./egress-panels";
import { useEgress } from "./use-egress";

const ThemedShieldCheck = withUnistyles(ShieldCheck, (theme) => ({
  color: theme.colors.statusDotSuccess,
}));

const MODES: readonly DeviceAccessMode[] = ["this_pc", "home_network", "vpn"];
const NO_OP = () => undefined;

export function NetworkScreen({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const isCompact = useIsCompactFormFactor();
  const deviceAccess = useDeviceAccess(serverId);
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
          <DeviceAccessPanel controls={deviceAccess} />
          {deviceAccess.access && deviceAccess.access.mode !== "this_pc" ? (
            <PagePanel title={t("network.pair.title")} hint={t("network.pair.hint")}>
              <View style={styles.panelBody}>
                <PairDeviceSection serverId={serverId} onClose={NO_OP} />
              </View>
            </PagePanel>
          ) : null}
          <SendsNothingPanel />
        </View>
      </View>
    </View>
  );
}

function DeviceAccessPanel({ controls }: { controls: DeviceAccessControls }) {
  const { t } = useTranslation();
  const { access, supported } = controls;

  let body: ReactNode;
  if (!supported) {
    body = <Text style={styles.note}>{t("network.devices.updateHost")}</Text>;
  } else if (controls.loadError) {
    body = <Text style={styles.error}>{controls.loadError}</Text>;
  } else if (!access) {
    body = <Text style={styles.note}>{t("network.devices.loading")}</Text>;
  } else {
    body = <DeviceAccessOptions access={access} controls={controls} />;
  }

  return (
    <PagePanel
      title={t("network.devices.title")}
      hint={t("network.devices.hint")}
      testID="network-device-access"
    >
      <View style={styles.optionsBody}>{body}</View>
    </PagePanel>
  );
}

function DeviceAccessOptions({
  access,
  controls,
}: {
  access: DeviceAccessStatePayload;
  controls: DeviceAccessControls;
}) {
  const { t } = useTranslation();
  const [choosingVpn, setChoosingVpn] = useState(false);
  const disabled = access.locked !== null || controls.pendingMode !== null;

  const handleSelect = useCallback(
    (mode: DeviceAccessMode) => {
      if (mode !== "vpn") {
        setChoosingVpn(false);
        void controls.setAccess(mode);
        return;
      }
      const only = access.vpnCandidates.length === 1 ? access.vpnCandidates[0] : undefined;
      if (only && access.mode !== "vpn") {
        void controls.setAccess("vpn", only.address);
        return;
      }
      setChoosingVpn(true);
    },
    [access.mode, access.vpnCandidates, controls],
  );

  const handleUseVpnAddress = useCallback(
    async (address: string) => {
      if (await controls.setAccess("vpn", address)) setChoosingVpn(false);
    },
    [controls],
  );

  return (
    <View>
      {MODES.map((mode) => (
        <AccessOption
          key={mode}
          mode={mode}
          selected={(controls.pendingMode ?? access.mode) === mode}
          disabled={disabled}
          detail={mode === "vpn" && access.mode === "vpn" ? access.vpnAddress : null}
          onSelect={handleSelect}
        />
      ))}
      {choosingVpn && access.locked === null ? (
        <VpnAddressPicker
          access={access}
          busy={controls.pendingMode !== null}
          onUse={handleUseVpnAddress}
        />
      ) : null}
      {access.locked ? <Text style={styles.note}>{access.locked}</Text> : null}
      {controls.changeError ? <Text style={styles.error}>{controls.changeError}</Text> : null}
      {access.mode !== "this_pc" ? (
        <Text style={styles.note}>{t("network.devices.encrypted")}</Text>
      ) : null}
    </View>
  );
}

const MODE_COPY: Record<DeviceAccessMode, { label: string; hint: string }> = {
  this_pc: { label: "network.devices.off.label", hint: "network.devices.off.hint" },
  home_network: { label: "network.devices.home.label", hint: "network.devices.home.hint" },
  vpn: { label: "network.devices.vpn.label", hint: "network.devices.vpn.hint" },
};

function AccessOption({
  mode,
  selected,
  disabled,
  detail,
  onSelect,
}: {
  mode: DeviceAccessMode;
  selected: boolean;
  disabled: boolean;
  detail: string | null;
  onSelect: (mode: DeviceAccessMode) => void;
}) {
  const { t } = useTranslation();
  const handlePress = useCallback(() => onSelect(mode), [mode, onSelect]);
  const accessibilityState = useMemo(() => ({ checked: selected, disabled }), [disabled, selected]);
  const copy = MODE_COPY[mode];
  const hint = detail ? t("network.devices.vpn.listening", { address: detail }) : t(copy.hint);

  return (
    <PressHighlight
      style={styles.option}
      onPress={handlePress}
      disabled={disabled}
      accessibilityRole="radio"
      accessibilityState={accessibilityState}
      testID={`network-device-access-${mode}`}
    >
      <View style={selected ? styles.radioSelected : styles.radio} />
      <View style={styles.optionText}>
        <Text style={styles.optionLabel}>{t(copy.label)}</Text>
        <Text style={styles.optionHint}>{hint}</Text>
      </View>
    </PressHighlight>
  );
}

function VpnAddressPicker({
  access,
  busy,
  onUse,
}: {
  access: DeviceAccessStatePayload;
  busy: boolean;
  onUse: (address: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [typed, setTyped] = useState(access.vpnAddress ?? access.vpnCandidates[0]?.address ?? "");
  const [picked, setPicked] = useState(0);
  const handlePick = useCallback((address: string) => {
    setTyped(address);
    setPicked((count) => count + 1);
  }, []);
  const handleUse = useCallback(() => {
    void onUse(typed.trim());
  }, [onUse, typed]);

  return (
    <View style={styles.vpnPicker} testID="network-vpn-picker">
      {access.vpnCandidates.length === 0 ? (
        <Text style={styles.optionHint}>{t("network.devices.vpnNone")}</Text>
      ) : (
        <View style={styles.candidates}>
          {access.vpnCandidates.map((candidate) => (
            <VpnCandidate
              key={candidate.address}
              address={candidate.address}
              interfaceName={candidate.interfaceName}
              selected={typed === candidate.address}
              onPick={handlePick}
            />
          ))}
        </View>
      )}
      <View style={styles.vpnRow}>
        <AdaptiveTextInput
          initialValue={typed}
          resetKey={picked}
          onChangeText={setTyped}
          placeholder="100.101.102.103"
          accessibilityLabel={t("network.devices.vpnAddress")}
          autoCapitalize="none"
          autoCorrect={false}
          style={styles.vpnInput}
          testID="network-vpn-address"
        />
        <Button onPress={handleUse} disabled={busy || typed.trim().length === 0}>
          {busy ? t("network.devices.changing") : t("network.devices.vpnUse")}
        </Button>
      </View>
    </View>
  );
}

function VpnCandidate({
  address,
  interfaceName,
  selected,
  onPick,
}: {
  address: string;
  interfaceName: string;
  selected: boolean;
  onPick: (address: string) => void;
}) {
  const handlePress = useCallback(() => onPick(address), [address, onPick]);
  return (
    <Button variant={selected ? "secondary" : "outline"} size="sm" onPress={handlePress}>
      {`${address} (${interfaceName})`}
    </Button>
  );
}

function SendsNothingPanel() {
  const { t } = useTranslation();
  return (
    <PagePanel testID="network-sends-nothing">
      <View style={styles.sendsNothing}>
        <ThemedShieldCheck size={20} strokeWidth={2} />
        <View style={styles.optionText}>
          <Text style={styles.panelTitle}>{t("network.sendsNothing.title")}</Text>
          <Text style={styles.sendsNothingBody}>{t("network.sendsNothing.body")}</Text>
        </View>
      </View>
    </PagePanel>
  );
}

const styles = StyleSheet.create((theme) => ({
  page: {
    gap: theme.spacing[4],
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
    gap: theme.spacing[4],
  },
  columnsCompact: {
    flexDirection: "column",
    gap: theme.spacing[4],
  },
  mainColumn: {
    flex: 1.35,
    minWidth: 0,
    gap: theme.spacing[4],
  },
  sideColumn: {
    flex: 1,
    minWidth: 0,
    gap: theme.spacing[4],
  },
  sideColumnCompact: {
    gap: theme.spacing[4],
  },
  panelBody: {
    paddingHorizontal: theme.spacing[4],
    paddingBottom: theme.spacing[4],
  },
  optionsBody: {
    paddingHorizontal: theme.spacing[4],
    paddingBottom: theme.spacing[3],
  },
  option: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: theme.spacing[3],
    paddingVertical: theme.spacing[2],
    borderRadius: theme.borderRadius.md,
  },
  radio: {
    marginTop: 1,
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.5,
    borderColor: theme.colors.foregroundMuted,
  },
  radioSelected: {
    marginTop: 1,
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 5,
    borderColor: theme.colors.accent,
  },
  optionText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  optionLabel: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
  },
  optionHint: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  vpnPicker: {
    gap: theme.spacing[2],
    paddingLeft: 18 + theme.spacing[3],
    paddingVertical: theme.spacing[2],
  },
  candidates: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: theme.spacing[2],
  },
  vpnRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  vpnInput: {
    flex: 1,
    minWidth: 0,
    backgroundColor: theme.colors.surface2,
    borderRadius: theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: theme.colors.border,
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[2],
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
  },
  note: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    paddingTop: theme.spacing[2],
  },
  error: {
    color: theme.colors.statusDanger,
    fontSize: theme.fontSize.sm,
    paddingTop: theme.spacing[2],
  },
  sendsNothing: {
    flexDirection: "row",
    gap: theme.spacing[3],
    padding: theme.spacing[4],
  },
  panelTitle: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.lg,
    fontWeight: theme.fontWeight.semibold,
  },
  sendsNothingBody: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    lineHeight: 19,
  },
}));
