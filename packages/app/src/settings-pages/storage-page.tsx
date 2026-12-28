import { ROUND_DATASET } from "@/styles/round";
import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import type { CleanupSettings, StorageUsage } from "@ganger/protocol/settings-pages";
import {
  PageColumn,
  PageColumns,
  PageHeading,
  PagePanel,
  SelectBox,
  SettingRow,
} from "@/connections/page-parts";
import { PressHighlight } from "@/components/ui/press-highlight";
import { useToast } from "@/contexts/toast-context";
import { getIsElectron } from "@/constants/platform";
import { openDesktopTarget, useDesktopOpenTargets } from "@/workspace/desktop-open-targets";
import { WEIGHT_MEDIUM } from "@/shell/frame-type";
import { CODE_SURFACE_DATASET } from "@/styles/code-surface";
import {
  useSettingsPages,
  useStorageUsage,
  type SettingsPagesControls,
} from "./use-settings-pages";

const GB = 1024 ** 3;
const NEVER = "never";

/** "6.1 GB", "350 MB": one decimal for gigabytes, whole megabytes below that. */
export function formatBytes(bytes: number, locale: string | undefined): string {
  const unit = bytes >= GB ? "gigabyte" : "megabyte";
  const value = bytes >= GB ? bytes / GB : Math.max(bytes / 1024 ** 2, bytes > 0 ? 0.1 : 0);
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit,
    unitDisplay: "short",
    maximumFractionDigits: bytes >= GB || value < 10 ? 1 : 0,
  }).format(value);
}

const MERGED_DAYS = [1, 3, 7, 14, 30];
const DISCARDED_DAYS = [1, 3, 7, 30];
const HISTORY_DAYS = [30, 91, 182, 365];
const LIMITS_GB = [5, 10, 20, 50, 100];

/** Settings > Storage, board 19.22. */
export function StoragePage({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const controls = useSettingsPages(serverId);
  const storage = useStorageUsage(serverId);
  return (
    <View style={styles.page} testID="storage-page">
      <PageHeading
        title={t("shell.settingsNav.storage")}
        subtitle={t("shell.pages.storageSubtitle")}
      />
      {controls.settings ? (
        <PageColumns>
          <PageColumn>
            <SpaceCard
              usage={storage.usage}
              cleanup={controls.settings.cleanup}
              loadError={storage.loadError}
              controls={controls}
            />
          </PageColumn>
          <PageColumn flex={1.2}>
            <CleanupCard
              cleanup={controls.settings.cleanup}
              controls={controls}
              usage={storage.usage}
              cleaning={storage.cleaning}
              onCleanUp={storage.cleanUp}
            />
          </PageColumn>
        </PageColumns>
      ) : (
        <Text style={styles.note}>{controls.loadError ?? t("settingsPages.loading")}</Text>
      )}
      {controls.saveError ? <Text style={styles.error}>{controls.saveError}</Text> : null}
    </View>
  );
}

function SpaceCard({
  usage,
  cleanup,
  loadError,
  controls,
}: {
  usage: StorageUsage | null;
  cleanup: CleanupSettings;
  loadError: string | null;
  controls: SettingsPagesControls;
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage;
  const limit = cleanup.limitBytes;
  const { save } = controls;
  const limitOptions = useMemo(
    () => LIMITS_GB.map((gb) => ({ value: String(gb * GB), label: formatBytes(gb * GB, locale) })),
    [locale],
  );
  const handleLimit = useCallback(
    (value: string) => void save({ cleanup: { limitBytes: Number(value) } }),
    [save],
  );
  if (!usage) {
    return (
      <PagePanel outlined title={t("settingsPages.storage.space")} headerStyle={styles.header}>
        <Text style={styles.measuring}>{loadError ?? t("settingsPages.storage.measuring")}</Text>
      </PagePanel>
    );
  }
  const used = usage.jobFolders.bytes + usage.history.bytes;
  const left = Math.max(limit - used, 0);
  const scale = Math.max(limit, used);
  return (
    <PagePanel
      outlined
      title={t("settingsPages.storage.space")}
      hint={t("settingsPages.storage.ofLimit", {
        used: formatBytes(used, locale),
        limit: formatBytes(limit, locale),
      })}
      headerStyle={styles.header}
      testID="storage-space"
    >
      <View style={styles.spaceBody}>
        <View style={styles.bar}>
          <BarPart share={usage.jobFolders.bytes / scale} style={styles.barJobs} />
          <BarPart share={usage.history.bytes / scale} style={styles.barHistory} />
          <View style={[styles.barLeft, { flex: Math.max(left / scale, 0.0001) }]} />
        </View>
        <Legend
          dot={styles.dotJobs}
          label={t("settingsPages.storage.jobFolders")}
          value={t("settingsPages.storage.folders", {
            size: formatBytes(usage.jobFolders.bytes, locale),
            count: usage.jobFolders.count,
          })}
        />
        <Legend
          dot={styles.dotHistory}
          label={t("settingsPages.storage.history")}
          value={formatBytes(usage.history.bytes, locale)}
        />
        <Legend
          dot={styles.dotLeft}
          label={t("settingsPages.storage.left")}
          value={formatBytes(left, locale)}
        />
      </View>
      <SettingRow first={false} label={t("settingsPages.storage.limit")}>
        <SelectBox
          value={String(limit)}
          label={formatBytes(limit, locale)}
          options={limitOptions}
          onChange={handleLimit}
          width={120}
          title={t("settingsPages.storage.limit")}
          testID="storage-limit"
        />
      </SettingRow>
    </PagePanel>
  );
}

function BarPart({ share, style }: { share: number; style: object }) {
  if (share <= 0) return null;
  return <View style={[style, { flex: share }]} />;
}

function Legend({ dot, label, value }: { dot: object; label: string; value: string }) {
  return (
    <View style={styles.legend}>
      <View style={styles.legendName}>
        <View dataSet={ROUND_DATASET} style={[styles.dot, dot]} />
        <Text style={styles.legendLabel} numberOfLines={1}>
          {label}
        </Text>
      </View>
      <Text style={styles.legendValue} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

function CleanupCard({
  cleanup,
  controls,
  usage,
  cleaning,
  onCleanUp,
}: {
  cleanup: CleanupSettings;
  controls: SettingsPagesControls;
  usage: StorageUsage | null;
  cleaning: boolean;
  onCleanUp: ReturnType<typeof useStorageUsage>["cleanUp"];
}) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const { save } = controls;
  const [message, setMessage] = useState<string | null>(null);
  const dayOptions = useCallback(
    (choices: number[], current: number | null) => {
      const values =
        current !== null && !choices.includes(current) ? [...choices, current] : choices;
      return [
        ...values
          .toSorted((a, b) => a - b)
          .map((days) => ({ value: String(days), label: daysLabel(days, t) })),
        { value: NEVER, label: t("settingsPages.storage.keepForGood") },
      ];
    },
    [t],
  );
  const pick = useCallback(
    (key: "mergedJobFolderDays" | "discardedJobDays" | "chatHistoryDays") => (value: string) =>
      void save({ cleanup: { [key]: value === NEVER ? null : Number(value) } }),
    [save],
  );
  const handleMerged = useMemo(() => pick("mergedJobFolderDays"), [pick]);
  const handleDiscarded = useMemo(() => pick("discardedJobDays"), [pick]);
  const handleHistory = useMemo(() => pick("chatHistoryDays"), [pick]);

  const handleCleanUp = useCallback(async () => {
    setMessage(null);
    const result = await onCleanUp();
    if (!result) return;
    if (result.error) {
      toast.error(result.error);
      return;
    }
    setMessage(
      result.removed === 0
        ? t("settingsPages.storage.nothingToClean")
        : t("settingsPages.storage.cleaned", {
            count: result.removed,
            size: formatBytes(result.freedBytes, i18n.resolvedLanguage),
          }),
    );
  }, [i18n.resolvedLanguage, onCleanUp, t, toast]);
  const handleCleanUpPress = useCallback(() => void handleCleanUp(), [handleCleanUp]);
  const openFolder = useOpenFolder(usage?.jobFoldersAbsolutePath ?? null);

  return (
    <PagePanel
      outlined
      title={t("settingsPages.storage.cleanUp")}
      headerStyle={styles.header}
      testID="storage-cleanup"
    >
      <SettingRow
        first
        label={t("settingsPages.storage.merged")}
        hint={t("settingsPages.storage.mergedHint")}
      >
        <SelectBox
          value={cleanup.mergedJobFolderDays === null ? NEVER : String(cleanup.mergedJobFolderDays)}
          options={dayOptions(MERGED_DAYS, cleanup.mergedJobFolderDays)}
          onChange={handleMerged}
          width={120}
          title={t("settingsPages.storage.merged")}
          testID="storage-merged"
        />
      </SettingRow>
      <SettingRow first={false} label={t("settingsPages.storage.discarded")}>
        <SelectBox
          value={cleanup.discardedJobDays === null ? NEVER : String(cleanup.discardedJobDays)}
          options={dayOptions(DISCARDED_DAYS, cleanup.discardedJobDays)}
          onChange={handleDiscarded}
          width={120}
          title={t("settingsPages.storage.discarded")}
          testID="storage-discarded"
        />
      </SettingRow>
      <SettingRow first={false} label={t("settingsPages.storage.keepHistory")}>
        <SelectBox
          value={cleanup.chatHistoryDays === null ? NEVER : String(cleanup.chatHistoryDays)}
          options={dayOptions(HISTORY_DAYS, cleanup.chatHistoryDays)}
          onChange={handleHistory}
          width={120}
          title={t("settingsPages.storage.keepHistory")}
          testID="storage-history"
        />
      </SettingRow>
      <SettingRow first={false} label={t("settingsPages.storage.where")}>
        <Text style={styles.path} dataSet={CODE_SURFACE_DATASET} numberOfLines={1}>
          {usage?.jobFoldersPath ?? ""}
        </Text>
      </SettingRow>
      <View style={styles.buttons}>
        <ActionButton
          label={
            cleaning ? t("settingsPages.storage.cleaning") : t("settingsPages.storage.cleanNow")
          }
          onPress={handleCleanUpPress}
          disabled={cleaning}
          testID="storage-clean-now"
        />
        {openFolder ? (
          <ActionButton
            label={t("settingsPages.storage.openFolder")}
            onPress={openFolder}
            testID="storage-open-folder"
          />
        ) : null}
        {message ? (
          <Text style={styles.message} numberOfLines={1}>
            {message}
          </Text>
        ) : null}
      </View>
    </PagePanel>
  );
}

function daysLabel(days: number, t: ReturnType<typeof useTranslation>["t"]): string {
  if (days % 365 === 0) return t("settingsPages.storage.years", { count: days / 365 });
  if (days >= 28 && Math.round(days / 30.4) * 30.4 - days < 2) {
    return t("settingsPages.storage.months", { count: Math.round(days / 30.4) });
  }
  return t("settingsPages.storage.days", { count: days });
}

/** Opens the job folders in the file manager, when Ganger runs on this PC. */
function useOpenFolder(path: string | null): (() => void) | null {
  const { t } = useTranslation();
  const toast = useToast();
  const isElectron = getIsElectron();
  const { targets } = useDesktopOpenTargets({ isLocalExecution: isElectron && path !== null });
  const fileManager = targets.find((target) => target.kind === "file-manager");
  const open = useCallback(() => {
    if (!fileManager || !path) return;
    void openDesktopTarget({ editorId: fileManager.id, workspacePath: path }).catch(() =>
      toast.error(t("settingsPages.storage.openFailed")),
    );
  }, [fileManager, path, t, toast]);
  return fileManager && path ? open : null;
}

function ActionButton({
  label,
  onPress,
  disabled,
  testID,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  testID: string;
}) {
  const style = useCallback(
    ({ hovered }: { hovered?: boolean }) => [
      styles.action,
      hovered && !disabled ? styles.actionHovered : null,
      disabled ? styles.disabled : null,
    ],
    [disabled],
  );
  return (
    <PressHighlight
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      style={style}
      testID={testID}
    >
      <Text style={styles.actionLabel} numberOfLines={1}>
        {label}
      </Text>
    </PressHighlight>
  );
}

const styles = StyleSheet.create((theme) => ({
  page: {
    gap: 18,
  },
  header: {
    paddingBottom: 12,
  },
  measuring: {
    color: theme.colors.foregroundSecondary,
    fontSize: 12.5 * theme.textScale,
    paddingHorizontal: 18,
    paddingBottom: 16,
  },
  spaceBody: {
    paddingHorizontal: 18,
    paddingBottom: 16,
    gap: 12,
  },
  bar: {
    height: 10,
    borderRadius: 5,
    overflow: "hidden",
    flexDirection: "row",
    gap: 2,
  },
  barJobs: {
    backgroundColor: theme.colors.accent,
  },
  barHistory: {
    backgroundColor: theme.colors.terminal.brightMagenta,
  },
  barLeft: {
    backgroundColor: theme.colors.surfaceCardHover,
  },
  legend: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 12,
  },
  legendName: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flexShrink: 1,
    minWidth: 0,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  dotJobs: {
    backgroundColor: theme.colors.accent,
  },
  dotHistory: {
    backgroundColor: theme.colors.terminal.brightMagenta,
  },
  dotLeft: {
    backgroundColor: theme.colors.surfaceCardHover,
  },
  legendLabel: {
    color: theme.colors.foreground,
    fontSize: 13 * theme.textScale,
  },
  legendValue: {
    color: theme.colors.foregroundSecondary,
    fontSize: 13 * theme.textScale,
  },
  path: {
    color: theme.colors.foregroundSecondary,
    fontSize: 12.5 * theme.textScale,
    fontFamily: theme.fontFamily.mono,
    flexShrink: 1,
  },
  buttons: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
    paddingVertical: 12,
    paddingHorizontal: 18,
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
  },
  action: {
    height: 32,
    paddingHorizontal: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.colors.border,
    justifyContent: "center",
  },
  actionHovered: {
    backgroundColor: theme.colors.surfaceCardHover,
  },
  actionLabel: {
    color: theme.colors.foreground,
    fontSize: 13 * theme.textScale,
    fontWeight: WEIGHT_MEDIUM,
  },
  disabled: {
    opacity: 0.5,
  },
  message: {
    flexShrink: 1,
    color: theme.colors.foregroundSecondary,
    fontSize: 12.5 * theme.textScale,
  },
  note: {
    color: theme.colors.foregroundSecondary,
    fontSize: 13.5 * theme.textScale,
  },
  error: {
    color: theme.colors.statusDanger,
    fontSize: 12.5 * theme.textScale,
  },
}));
