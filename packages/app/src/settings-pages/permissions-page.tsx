import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { Lock } from "lucide-react-native";
import { JOB_ACTIONS, type JobAction, type JobActionLevel } from "@ganger/protocol/jobs";
import type { JobDefaultsSettings } from "@ganger/protocol/settings-pages";
import { agentName } from "@ganger/protocol/agent-names";
import {
  ChoiceGroup,
  PageColumn,
  PageColumns,
  PageHeading,
  PagePanel,
  SelectBox,
  SettingRow,
  type SelectOption,
} from "@/connections/page-parts";
import { jobRolesQueryKey } from "@/connections/quick-tasks-panel";
import { useFetchQuery } from "@/data/query";
import { useEgress } from "@/network/use-egress";
import { useProvidersSnapshot } from "@/hooks/use-providers-snapshot";
import { useHostFeature } from "@/runtime/host-features";
import { useHostRuntimeClient, useHostRuntimeIsConnected } from "@/runtime/host-runtime";
import { useSettingsPages, type SettingsPagesControls } from "./use-settings-pages";

const ThemedLock = withUnistyles(Lock, (theme) => ({ color: theme.colors.foregroundSecondary }));

const ACTION_COPY: Record<JobAction, { label: string; hint: string | null }> = {
  edit: { label: "settingsPages.permissions.edit", hint: null },
  run: { label: "settingsPages.permissions.run", hint: "settingsPages.permissions.runHint" },
  install: {
    label: "settingsPages.permissions.install",
    hint: "settingsPages.permissions.installHint",
  },
  commit: { label: "settingsPages.permissions.commit", hint: null },
  push: { label: "settingsPages.permissions.push", hint: "settingsPages.permissions.pushHint" },
};

const RUNNING_AT_ONCE = [1, 2, 3, 4, 5, 6, 8, 10];
const PAUSE_AT = [70, 80, 90, 95, 100];
const STOP_MINUTES = [15, 30, 45, 60, 90, 120, 240];
const STOP_TOKENS = [100_000, 250_000, 500_000, 1_000_000, 2_000_000, 5_000_000];
const WAIT = "wait";

/** "500k tokens", "1M tokens": the board's short form, in the reader's own digits. */
export function formatTokens(tokens: number, locale: string | undefined): string {
  return new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 })
    .format(tokens)
    .toLowerCase()
    .replace(/m$/, "M");
}

/** Settings > Permissions and limits, board 19.19. */
export function PermissionsPage({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const controls = useSettingsPages(serverId);
  return (
    <View style={styles.page} testID="permissions-page">
      <PageHeading
        title={t("shell.settingsNav.permissions")}
        subtitle={t("shell.pages.permissionsSubtitle")}
      />
      {controls.settings ? (
        <PageColumns>
          <PageColumn flex={1.3}>
            <PermissionsCard
              serverId={serverId}
              controls={controls}
              defaults={controls.settings.jobDefaults}
            />
          </PageColumn>
          <PageColumn>
            <LimitsCard
              serverId={serverId}
              controls={controls}
              defaults={controls.settings.jobDefaults}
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

function PermissionsCard({
  serverId,
  controls,
  defaults,
}: {
  serverId: string;
  controls: SettingsPagesControls;
  defaults: JobDefaultsSettings;
}) {
  const { t } = useTranslation();
  const levels = useMemo(
    () => [
      { value: "allowed" as const, label: t("settingsPages.permissions.allow") },
      { value: "ask" as const, label: t("settingsPages.permissions.ask") },
      { value: "never" as const, label: t("settingsPages.permissions.never") },
    ],
    [t],
  );
  const { save } = controls;
  // The sandbox that blocks the network also keeps agents to the job folder; without it, say so.
  const { egress } = useEgress(serverId);
  const enforcement = egress?.enforcement ?? null;
  const blocked = enforcement?.enforced === true;
  return (
    <PagePanel
      outlined
      title={t("settingsPages.permissions.title")}
      hint={t("settingsPages.permissions.hint")}
      headerStyle={styles.header}
      testID="permissions-card"
    >
      {JOB_ACTIONS.map((action, index) => (
        <PermissionRow
          key={action}
          action={action}
          first={index === 0}
          level={defaults.permissions[action]}
          levels={levels}
          onChange={save}
        />
      ))}
      <SettingRow
        first={false}
        label={t("settingsPages.permissions.outside")}
        hint={
          blocked || !enforcement?.reason
            ? t("settingsPages.permissions.outsideHint")
            : enforcement.reason
        }
        testID="permissions-outside"
      >
        <View style={styles.fixed}>
          <ThemedLock size={13} strokeWidth={2} />
          <Text style={styles.fixedLabel} numberOfLines={1}>
            {blocked
              ? t("settingsPages.permissions.alwaysBlocked")
              : t("settingsPages.permissions.notBlocked")}
          </Text>
        </View>
      </SettingRow>
    </PagePanel>
  );
}

function PermissionRow({
  action,
  first,
  level,
  levels,
  onChange,
}: {
  action: JobAction;
  first: boolean;
  level: JobActionLevel;
  levels: { value: JobActionLevel; label: string }[];
  onChange: SettingsPagesControls["save"];
}) {
  const { t } = useTranslation();
  const copy = ACTION_COPY[action];
  const handleChange = useCallback(
    (next: JobActionLevel) => {
      void onChange({ jobDefaults: { permissions: { [action]: next } } });
    },
    [action, onChange],
  );
  return (
    <SettingRow
      first={first}
      label={t(copy.label)}
      hint={copy.hint ? t(copy.hint) : null}
      testID={`permissions-${action}`}
    >
      <ChoiceGroup
        options={levels}
        value={level}
        onChange={handleChange}
        style={styles.levels}
        testID={`permissions-${action}-level`}
      />
    </SettingRow>
  );
}

function LimitsCard({
  serverId,
  controls,
  defaults,
}: {
  serverId: string;
  controls: SettingsPagesControls;
  defaults: JobDefaultsSettings;
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage;
  const { save } = controls;
  const workerName = useWorkerAgentName(serverId);
  const fallbackOptions = useFallbackOptions(serverId);

  const runningOptions = useMemo(
    () => RUNNING_AT_ONCE.map((count) => ({ value: String(count), label: String(count) })),
    [],
  );
  const pauseOptions = useMemo(
    () =>
      PAUSE_AT.map((percent) => ({
        value: String(percent),
        label:
          percent === 100
            ? t("settingsPages.limits.neverPause")
            : new Intl.NumberFormat(locale, { style: "percent" }).format(percent / 100),
      })),
    [locale, t],
  );
  const minuteOptions = useMemo(
    () =>
      withCurrent(STOP_MINUTES, defaults.limits.minutes).map((minutes) => ({
        value: String(minutes),
        label: t("settingsPages.limits.minutes", { count: minutes }),
      })),
    [defaults.limits.minutes, t],
  );
  const tokenOptions = useMemo(
    () =>
      withCurrent(STOP_TOKENS, defaults.limits.tokens).map((tokens) => ({
        value: String(tokens),
        label: t("settingsPages.limits.tokens", { amount: formatTokens(tokens, locale) }),
      })),
    [defaults.limits.tokens, locale, t],
  );

  const handleRunning = useCallback(
    (value: string) => void save({ jobDefaults: { maxRunningAgents: Number(value) } }),
    [save],
  );
  const handlePause = useCallback(
    (value: string) => void save({ jobDefaults: { pausePlanAtPercent: Number(value) } }),
    [save],
  );
  const handleMinutes = useCallback(
    (value: string) => void save({ jobDefaults: { limits: { minutes: Number(value) } } }),
    [save],
  );
  const handleTokens = useCallback(
    (value: string) => void save({ jobDefaults: { limits: { tokens: Number(value) } } }),
    [save],
  );
  const handleFallback = useCallback(
    (value: string) =>
      void save({ jobDefaults: { fallbackProvider: value === WAIT ? null : value } }),
    [save],
  );

  return (
    <>
      <PagePanel
        outlined
        title={t("settingsPages.limits.title")}
        hint={t("settingsPages.limits.hint")}
        headerStyle={styles.header}
        testID="limits-card"
      >
        <SettingRow first label={t("settingsPages.limits.running")} testID="limits-running">
          <SelectBox
            value={String(defaults.maxRunningAgents)}
            options={runningOptions}
            onChange={handleRunning}
            width={90}
            title={t("settingsPages.limits.running")}
            testID="limits-running-select"
          />
        </SettingRow>
        <SettingRow
          first={false}
          label={t("settingsPages.limits.pause")}
          hint={t("settingsPages.limits.pauseHint")}
          testID="limits-pause"
        >
          <SelectBox
            value={String(defaults.pausePlanAtPercent)}
            options={pauseOptions}
            onChange={handlePause}
            width={90}
            title={t("settingsPages.limits.pause")}
            testID="limits-pause-select"
          />
        </SettingRow>
        <SettingRow
          first={false}
          label={t("settingsPages.limits.stop")}
          hint={t("settingsPages.limits.stopHint")}
          testID="limits-stop"
        >
          <View style={styles.pair}>
            <SelectBox
              value={String(defaults.limits.minutes)}
              options={minuteOptions}
              onChange={handleMinutes}
              width={110}
              title={t("settingsPages.limits.stop")}
              testID="limits-stop-minutes"
            />
            <SelectBox
              value={String(defaults.limits.tokens)}
              options={tokenOptions}
              onChange={handleTokens}
              width={140}
              title={t("settingsPages.limits.stop")}
              testID="limits-stop-tokens"
            />
          </View>
        </SettingRow>
        <SettingRow
          first={false}
          label={t("settingsPages.limits.fallback", { agent: workerName })}
          testID="limits-fallback"
        >
          <SelectBox
            value={defaults.fallbackProvider ?? WAIT}
            options={fallbackOptions}
            onChange={handleFallback}
            width={160}
            title={t("settingsPages.limits.fallback", { agent: workerName })}
            testID="limits-fallback-select"
          />
        </SettingRow>
      </PagePanel>
      <Text style={styles.limitsNote}>{t("settingsPages.limits.note")}</Text>
    </>
  );
}

/** The usual choices, plus the saved value when it was set by hand to something else. */
function withCurrent(choices: number[], current: number): number[] {
  return choices.includes(current) ? choices : [...choices, current].sort((a, b) => a - b);
}

/** The agent jobs work with by default, as Who does what on Connections sets it. */
function useWorkerAgentName(serverId: string): string {
  const { t } = useTranslation();
  const client = useHostRuntimeClient(serverId);
  const isConnected = useHostRuntimeIsConnected(serverId);
  const rolesSupported = useHostFeature(serverId, "jobRoles");
  const { entries } = useProvidersSnapshot(serverId);
  const roles = useFetchQuery({
    queryKey: jobRolesQueryKey(serverId),
    queryFn: async () => {
      if (!client) throw new Error(t("workspace.terminal.hostDisconnected"));
      return client.getJobRoles();
    },
    enabled: rolesSupported && Boolean(client && isConnected),
    dataShape: "value",
    staleTimeMs: 30_000,
  });
  const provider = roles.data?.worker?.provider ?? "claude";
  const entry = entries?.find((candidate) => candidate.provider === provider);
  return agentName({ provider, label: entry?.label });
}

/** Wait, or any agent set up on this host. */
function useFallbackOptions(serverId: string): SelectOption<string>[] {
  const { t } = useTranslation();
  const { entries } = useProvidersSnapshot(serverId);
  return useMemo(
    () => [
      { value: WAIT, label: t("settingsPages.limits.wait") },
      ...(entries ?? [])
        .filter((entry) => entry.enabled !== false && entry.status !== "unavailable")
        .map((entry) => ({ value: entry.provider, label: agentName(entry) })),
    ],
    [entries, t],
  );
}

const styles = StyleSheet.create((theme) => ({
  page: {
    gap: 18,
  },
  header: {
    paddingBottom: 12,
  },
  levels: {
    width: 260,
  },
  fixed: {
    width: 260,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 6,
  },
  fixedLabel: {
    color: theme.colors.foregroundSecondary,
    fontSize: 12.5 * theme.textScale,
  },
  pair: {
    flexDirection: "row",
    gap: 8,
  },
  note: {
    color: theme.colors.foregroundSecondary,
    fontSize: 13.5 * theme.textScale,
  },
  limitsNote: {
    paddingHorizontal: 4,
    fontSize: 12 * theme.textScale,
    color: theme.colors.foregroundMuted,
  },
  error: {
    color: theme.colors.statusDanger,
    fontSize: 12.5 * theme.textScale,
  },
}));
