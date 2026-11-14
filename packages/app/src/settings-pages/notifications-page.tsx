import { ChevronDown } from "lucide-react-native";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import {
  mergeNotificationSettings,
  resolveNotificationSettings,
  type NotificationSettings,
  type NotificationSettingsWire,
  type QuietHoursWeekends,
} from "@ganger/protocol/notification-settings";
import { PageHeading } from "@/connections/page-parts";
import { PressHighlight } from "@/components/ui/press-highlight";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useIsCompactFormFactor } from "@/constants/layout";
import { useToast } from "@/contexts/toast-api-context";
import { useDaemonConfig } from "@/hooks/use-daemon-config";
import { forgetNotificationSettings } from "@/notify/center";
import type { Theme } from "@/styles/theme";

type BooleanSetting = "jobNeedsMe" | "jobReadyToReview" | "jobFailed" | "jobMerged" | "playSound";

// Every half hour, which is as fine as anyone sets a quiet window.
const TIMES = Array.from({ length: 48 }, (_, index) => {
  const hours = String(Math.floor(index / 2)).padStart(2, "0");
  return `${hours}:${index % 2 === 0 ? "00" : "30"}`;
});

const ThemedChevron = withUnistyles(ChevronDown);
const chevronColor = (theme: Theme) => ({ color: theme.colors.foregroundSecondary });

/**
 * The host's notification settings with the user's unsaved changes laid over them, so a toggle
 * moves the moment it is pressed.
 */
function useNotificationSettings(serverId: string) {
  const { t } = useTranslation();
  const toast = useToast();
  const { config, patchConfig } = useDaemonConfig(serverId);
  const [pending, setPending] = useState<NotificationSettingsWire | null>(null);
  const saved = config?.notifications;
  const settings = useMemo(
    () =>
      pending ? mergeNotificationSettings(saved, pending) : resolveNotificationSettings(saved),
    [pending, saved],
  );
  const change = useCallback(
    (patch: NotificationSettingsWire) => {
      setPending((current) => ({
        ...current,
        ...patch,
        quietHours: { ...current?.quietHours, ...patch.quietHours },
      }));
      void patchConfig({ notifications: patch })
        .then(() => forgetNotificationSettings(serverId))
        .catch(() => toast.error(t("notify.settings.saveFailed")))
        .finally(() => setPending(null));
    },
    [patchConfig, serverId, t, toast],
  );
  return { settings, change, loaded: config !== null };
}

function BoardToggle({
  value,
  onChange,
  label,
  disabled,
  testID,
}: {
  value: boolean;
  onChange: (value: boolean) => void;
  label: string;
  disabled?: boolean;
  testID?: string;
}) {
  const toggle = useCallback(() => onChange(!value), [onChange, value]);
  const state = useMemo(() => ({ checked: value, disabled: disabled === true }), [disabled, value]);
  return (
    <PressHighlight
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={state}
      disabled={disabled}
      onPress={toggle}
      hitSlop={8}
      style={[styles.toggle, value ? styles.toggleOn : styles.toggleOff]}
      testID={testID}
    >
      <View style={value ? styles.thumbOn : styles.thumbOff} />
    </PressHighlight>
  );
}

function SettingRow({
  label,
  hint,
  first,
  disabled,
  children,
}: {
  label: string;
  hint?: string;
  first?: boolean;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <View style={[styles.row, !first && styles.rowDivided, disabled && styles.rowDisabled]}>
      <View style={styles.rowText}>
        <Text style={styles.rowLabel}>{label}</Text>
        {hint ? <Text style={styles.rowHint}>{hint}</Text> : null}
      </View>
      {children}
    </View>
  );
}

function ToggleRow({
  setting,
  label,
  hint,
  first,
  settings,
  change,
}: {
  setting: BooleanSetting;
  label: string;
  hint?: string;
  first?: boolean;
  settings: NotificationSettings;
  change: (patch: NotificationSettingsWire) => void;
}) {
  const onChange = useCallback((value: boolean) => change({ [setting]: value }), [change, setting]);
  return (
    <SettingRow label={label} hint={hint} first={first}>
      <BoardToggle
        value={settings[setting]}
        onChange={onChange}
        label={label}
        testID={`notifications-${setting}`}
      />
    </SettingRow>
  );
}

function SelectOption<T extends string>({
  value,
  label,
  selected,
  onChange,
}: {
  value: T;
  label: string;
  selected: boolean;
  onChange: (value: T) => void;
}) {
  const select = useCallback(() => onChange(value), [onChange, value]);
  return (
    <DropdownMenuItem selected={selected} onSelect={select}>
      {label}
    </DropdownMenuItem>
  );
}

function SelectBox<T extends string>({
  value,
  options,
  onChange,
  label,
  width,
  disabled,
  testID,
}: {
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  label: string;
  width: number;
  disabled?: boolean;
  testID?: string;
}) {
  const [open, setOpen] = useState(false);
  const current = options.find((option) => option.value === value)?.label ?? value;
  return (
    <DropdownMenu open={open} onOpenChange={setOpen} compactMode="sheet">
      <DropdownMenuTrigger
        accessibilityRole="button"
        accessibilityLabel={label}
        disabled={disabled}
        style={[styles.select, { width }]}
        testID={testID}
      >
        <Text numberOfLines={1} style={styles.selectText}>
          {current}
        </Text>
        <ThemedChevron size={14} strokeWidth={2} uniProps={chevronColor} />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        offset={4}
        minWidth={width}
        maxHeight={320}
        scrollable
        sheetTitle={label}
      >
        {options.map((option) => (
          <SelectOption
            key={option.value}
            value={option.value}
            label={option.label}
            selected={option.value === value}
            onChange={onChange}
          />
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Card({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <Text style={styles.cardTitle} accessibilityRole="header">
          {title}
        </Text>
        <Text style={styles.cardHint}>{hint}</Text>
      </View>
      {children}
    </View>
  );
}

function QuietHoursCard({
  settings,
  change,
}: {
  settings: NotificationSettings;
  change: (patch: NotificationSettingsWire) => void;
}) {
  const { t } = useTranslation();
  const quiet = settings.quietHours;
  const off = !quiet.enabled;
  const times = useMemo(() => TIMES.map((time) => ({ value: time, label: time })), []);
  const weekends = useMemo(
    () => [
      { value: "quiet-all-day" as const, label: t("notify.settings.weekendsQuiet") },
      { value: "same-as-weekdays" as const, label: t("notify.settings.weekendsSame") },
    ],
    [t],
  );
  const setEnabled = useCallback(
    (enabled: boolean) => change({ quietHours: { enabled } }),
    [change],
  );
  const setFrom = useCallback((from: string) => change({ quietHours: { from } }), [change]);
  const setTo = useCallback((to: string) => change({ quietHours: { to } }), [change]);
  const setWeekends = useCallback(
    (value: QuietHoursWeekends) => change({ quietHours: { weekends: value } }),
    [change],
  );
  const setHold = useCallback(
    (holdNewJobs: boolean) => change({ quietHours: { holdNewJobs } }),
    [change],
  );
  return (
    <Card title={t("notify.settings.quietTitle")} hint={t("notify.settings.quietHint")}>
      <SettingRow label={t("notify.settings.quietOn")} first>
        <BoardToggle
          value={quiet.enabled}
          onChange={setEnabled}
          label={t("notify.settings.quietOn")}
          testID="notifications-quietHours"
        />
      </SettingRow>
      <SettingRow label={t("notify.settings.quietFrom")} disabled={off}>
        <View style={styles.timeRange}>
          <SelectBox
            value={quiet.from}
            options={times}
            onChange={setFrom}
            label={t("notify.settings.quietFrom")}
            width={100}
            disabled={off}
            testID="notifications-quiet-from"
          />
          <Text style={styles.to}>{t("notify.settings.to")}</Text>
          <SelectBox
            value={quiet.to}
            options={times}
            onChange={setTo}
            label={t("notify.settings.quietTo")}
            width={100}
            disabled={off}
            testID="notifications-quiet-to"
          />
        </View>
      </SettingRow>
      <SettingRow label={t("notify.settings.weekends")} disabled={off}>
        <SelectBox
          value={quiet.weekends}
          options={weekends}
          onChange={setWeekends}
          label={t("notify.settings.weekends")}
          width={160}
          disabled={off}
          testID="notifications-weekends"
        />
      </SettingRow>
      <SettingRow
        label={t("notify.settings.holdNewJobs")}
        hint={t("notify.settings.holdNewJobsHint")}
        disabled={off}
      >
        <BoardToggle
          value={quiet.holdNewJobs}
          onChange={setHold}
          label={t("notify.settings.holdNewJobs")}
          disabled={off}
          testID="notifications-holdNewJobs"
        />
      </SettingRow>
    </Card>
  );
}

/** Settings > Notifications, board 19.20. */
export function NotificationsPage({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const isCompact = useIsCompactFormFactor();
  const { settings, change } = useNotificationSettings(serverId);
  return (
    <View style={styles.page}>
      <PageHeading
        title={t("shell.settingsNav.notifications")}
        subtitle={t("shell.pages.notificationsSubtitle")}
      />
      <View style={[styles.cards, isCompact && styles.cardsCompact]}>
        <View style={styles.column}>
          <Card title={t("notify.settings.tellMeWhen")} hint={t("notify.settings.tellMeWhenHint")}>
            <ToggleRow
              setting="jobNeedsMe"
              label={t("notify.settings.jobNeedsMe")}
              hint={t("notify.settings.jobNeedsMeHint")}
              first
              settings={settings}
              change={change}
            />
            <ToggleRow
              setting="jobReadyToReview"
              label={t("notify.settings.jobReadyToReview")}
              settings={settings}
              change={change}
            />
            <ToggleRow
              setting="jobFailed"
              label={t("notify.settings.jobFailed")}
              settings={settings}
              change={change}
            />
            <ToggleRow
              setting="jobMerged"
              label={t("notify.settings.jobMerged")}
              settings={settings}
              change={change}
            />
            <ToggleRow
              setting="playSound"
              label={t("notify.settings.playSound")}
              hint={t("notify.settings.playSoundHint")}
              settings={settings}
              change={change}
            />
          </Card>
        </View>
        <View style={styles.column}>
          <QuietHoursCard settings={settings} change={change} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  page: {
    gap: 18,
  },
  cards: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 18,
  },
  cardsCompact: {
    flexDirection: "column",
    alignItems: "stretch",
  },
  column: {
    flex: 1,
    minWidth: 0,
  },
  card: {
    borderRadius: theme.borderRadius.xl,
    borderWidth: 1,
    borderColor: theme.colors.border,
    overflow: "hidden",
  },
  cardHeader: {
    gap: 3,
    paddingTop: theme.spacing[3.5],
    paddingHorizontal: 18,
    paddingBottom: theme.spacing[3],
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  cardHint: {
    fontSize: 12.5,
    color: theme.colors.foregroundSecondary,
  },
  row: {
    minHeight: 56,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[4],
    paddingVertical: 10,
    paddingHorizontal: 18,
  },
  rowDivided: {
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
  },
  rowDisabled: {
    opacity: theme.opacity[50],
  },
  rowText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  rowLabel: {
    fontSize: 13.5,
    color: theme.colors.foreground,
  },
  rowHint: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundSecondary,
  },
  toggle: {
    width: 40,
    height: 20,
    flexShrink: 0,
    borderRadius: 10,
    justifyContent: "center",
  },
  toggleOn: {
    alignItems: "flex-end",
    paddingRight: 4,
    backgroundColor: theme.colors.accent,
  },
  toggleOff: {
    alignItems: "flex-start",
    paddingLeft: 2,
    borderWidth: 1.5,
    borderColor: theme.colors.foregroundMuted,
  },
  thumbOn: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: theme.colors.accentForeground,
  },
  thumbOff: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: theme.colors.foregroundSecondary,
  },
  timeRange: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  to: {
    fontSize: 13,
    color: theme.colors.foregroundSecondary,
  },
  select: {
    height: 32,
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: theme.spacing[2],
    paddingHorizontal: 10,
    borderRadius: theme.borderRadius.md,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surfaceField,
  },
  selectText: {
    flexShrink: 1,
    fontSize: 13,
    color: theme.colors.foreground,
  },
}));
