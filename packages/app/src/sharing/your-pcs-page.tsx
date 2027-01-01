import { useCallback, useMemo } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import type { SharingSettings } from "@ganger/protocol/share";
import { Switch } from "@/components/ui/switch";
import { ChoiceGroup, PageHeading, PagePanel, SettingRow } from "@/connections/page-parts";
import { WEIGHT_MEDIUM } from "@/shell/frame-type";
import { DeviceAccess } from "@/network/device-access";
import { PcIcon } from "./pc-icon";
import { linkedPcs, type LinkedPc } from "./sharing-model";
import { useSharingSettings } from "./use-sharing";

type SwitchKey = {
  [Key in keyof SharingSettings]: SharingSettings[Key] extends boolean ? Key : never;
}[keyof SharingSettings];

const KEPT_SAME: readonly SwitchKey[] = [
  "sameProjects",
  "sameNetwork",
  "sameMcpServers",
  "sendSecrets",
];
const WORK: readonly SwitchKey[] = ["keepCopies", "stayAwake"];

function PcRow({ pc, first }: { pc: LinkedPc; first: boolean }) {
  const { t } = useTranslation();
  let state = t("sharing.settings.connected");
  if (pc.here) state = t("sharing.panel.thisPc");
  else if (!pc.online) state = t("sharing.panel.off");
  return (
    <View style={[styles.pc, !first && styles.divided]} testID={`your-pcs-${pc.name}`}>
      <PcIcon type={pc.type} size={20} tone={pc.online ? "foreground" : "secondary"} />
      <View style={styles.lines}>
        <Text numberOfLines={1} style={styles.name}>
          {pc.name}
        </Text>
        <Text style={styles.note}>{state}</Text>
      </View>
    </View>
  );
}

function SwitchRow({
  name,
  first,
  settings,
  onSave,
}: {
  name: SwitchKey;
  first: boolean;
  settings: SharingSettings;
  onSave: (patch: Partial<SharingSettings>) => Promise<void>;
}) {
  const { t } = useTranslation();
  const change = useCallback((value: boolean) => void onSave({ [name]: value }), [name, onSave]);
  const label = t(`sharing.settings.${name}`);
  return (
    <SettingRow first={first} label={label} hint={t(`sharing.settings.${name}Hint`)}>
      <Switch
        value={settings[name]}
        onValueChange={change}
        accessibilityLabel={label}
        testID={`sharing-${name}`}
      />
    </SettingRow>
  );
}

/** Settings > Your PCs: which PCs share jobs, what they share, and which devices may connect. */
export function YourPcsPage({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const { state, save } = useSharingSettings();
  const pcs = useMemo(() => (state ? linkedPcs(state) : []), [state]);
  const newJobOptions = useMemo(
    () => [
      { value: "here", label: t("sharing.settings.newJobsHere") },
      ...pcs.flatMap((pc) =>
        pc.serverId && !pc.here ? [{ value: pc.serverId, label: pc.name }] : [],
      ),
      { value: "quieter", label: t("sharing.settings.newJobsQuieter") },
    ],
    [pcs, t],
  );
  const setNewJobs = useCallback((newJobsOn: string) => void save({ newJobsOn }), [save]);
  return (
    <View style={styles.page} testID="your-pcs-page">
      <PageHeading title={t("sharing.yourPcs")} subtitle={t("sharing.settings.subtitle")} />
      {state && pcs.length > 1 ? (
        <>
          <PagePanel outlined>
            {pcs.map((pc, index) => (
              <PcRow key={pc.serverId ?? pc.name} pc={pc} first={index === 0} />
            ))}
          </PagePanel>
          <PagePanel outlined title={t("sharing.settings.same")} headerStyle={styles.header}>
            {KEPT_SAME.map((name) => (
              <SwitchRow
                key={name}
                name={name}
                first={false}
                settings={state.settings}
                onSave={save}
              />
            ))}
            <SettingRow
              first={false}
              label={t("sharing.settings.signIns")}
              hint={t("sharing.settings.signInsHint")}
            />
          </PagePanel>
          <PagePanel outlined title={t("sharing.settings.work")} headerStyle={styles.header}>
            {WORK.map((name) => (
              <SwitchRow
                key={name}
                name={name}
                first={false}
                settings={state.settings}
                onSave={save}
              />
            ))}
            <SettingRow first={false} label={t("sharing.settings.newJobsOn")}>
              <ChoiceGroup
                options={newJobOptions}
                value={state.settings.newJobsOn}
                onChange={setNewJobs}
                testID="sharing-new-jobs"
              />
            </SettingRow>
          </PagePanel>
        </>
      ) : (
        <Text style={styles.note}>{t("sharing.settings.none")}</Text>
      )}
      <DeviceAccess serverId={serverId} />
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  page: {
    gap: 18,
  },
  header: {
    paddingBottom: 12,
  },
  pc: {
    minHeight: 58,
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingHorizontal: 18,
  },
  divided: {
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
  },
  lines: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  name: {
    fontSize: 14 * theme.textScale,
    fontWeight: WEIGHT_MEDIUM,
    color: theme.colors.foreground,
  },
  note: {
    fontSize: 12.5 * theme.textScale,
    color: theme.colors.foregroundSecondary,
  },
}));
