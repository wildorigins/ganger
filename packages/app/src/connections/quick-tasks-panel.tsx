import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { ChevronDown } from "lucide-react-native";
import { useQueryClient } from "@tanstack/react-query";
import type { AgentProvider } from "@ganger/protocol/agent-types";
import type { JobRoles } from "@ganger/protocol/messages";
import { CombinedModelSelector } from "@/components/combined-model-selector";
import { useFetchQuery } from "@/data/query";
import { useDaemonConfig } from "@/hooks/use-daemon-config";
import { useProvidersSnapshot } from "@/hooks/use-providers-snapshot";
import { buildSelectableProviderSelectorProviders } from "@/provider-selection/provider-selection";
import { useHostFeature } from "@/runtime/host-features";
import { useHostRuntimeClient, useHostRuntimeIsConnected } from "@/runtime/host-runtime";
import { WEIGHT_SEMIBOLD } from "@/shell/frame-type";
import { useSettingsPages } from "@/settings-pages/use-settings-pages";
import { listApiConnections } from "./api-connections";
import { agentName } from "@ganger/protocol/agent-names";

const ThemedChevron = withUnistyles(ChevronDown, (theme) => ({
  color: theme.colors.foregroundSecondary,
}));

type JobRoleName = "planner" | "worker" | "reviewer";
type Providers = ReturnType<typeof buildSelectableProviderSelectorProviders>;
type Snapshot = ReturnType<typeof useProvidersSnapshot>;

const JOB_ROLES: ReadonlyArray<{ name: JobRoleName; label: string; hint: string }> = [
  { name: "planner", label: "connections.roles.planner", hint: "connections.roles.plannerHint" },
  { name: "worker", label: "connections.roles.workers", hint: "connections.roles.workersHint" },
  { name: "reviewer", label: "connections.roles.reviewer", hint: "connections.roles.reviewerHint" },
];

export function jobRolesQueryKey(serverId: string) {
  return ["daemon-job-roles", serverId] as const;
}

/**
 * "Who does what": the default model for each kind of work. Planner, Workers
 * and Reviewer are the daemon's job roles; Quick tasks (commit messages,
 * titles and summaries) is its metadata generation setting.
 */
export function QuickTasksPanel({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const client = useHostRuntimeClient(serverId);
  const isConnected = useHostRuntimeIsConnected(serverId);
  const rolesSupported = useHostFeature(serverId, "jobRoles");
  const { config, patchConfig } = useDaemonConfig(serverId);
  const snapshot = useProvidersSnapshot(serverId);
  const { settings } = useSettingsPages(serverId);
  const [saveError, setSaveError] = useState<string | null>(null);
  const providers = useMemo(
    () => buildSelectableProviderSelectorProviders(snapshot.entries),
    [snapshot.entries],
  );
  const rolesQuery = useFetchQuery({
    queryKey: jobRolesQueryKey(serverId),
    queryFn: async () => {
      if (!client) throw new Error(t("workspace.terminal.hostDisconnected"));
      return client.getJobRoles();
    },
    enabled: rolesSupported && Boolean(client && isConnected),
    dataShape: "value",
    staleTimeMs: 30_000,
  });

  const saveRole = useCallback(
    async (name: JobRoleName, provider: AgentProvider, model: string) => {
      if (!client) return;
      setSaveError(null);
      const patch: JobRoles = { [name]: { provider, ...(model ? { model } : {}) } };
      try {
        const result = await client.setJobRoles(patch);
        queryClient.setQueryData(jobRolesQueryKey(serverId), result.roles);
        setSaveError(result.error);
      } catch (error) {
        setSaveError(error instanceof Error ? error.message : String(error));
      }
    },
    [client, queryClient, serverId],
  );

  const quickTasks = config?.metadataGeneration.providers[0] ?? null;
  const offline = useMemo(
    () =>
      quickTasks !== null &&
      listApiConnections(config).some(
        (connection) =>
          connection.kind === "local" && connection.providerId === quickTasks.provider,
      ),
    [config, quickTasks],
  );
  const saveQuickTasks = useCallback(
    async (_name: "quick", provider: AgentProvider, model: string) => {
      setSaveError(null);
      try {
        await patchConfig({
          metadataGeneration: {
            providers: [
              { provider, ...(model ? { model } : {}) },
              ...(config?.metadataGeneration.providers.slice(1) ?? []),
            ],
          },
        });
      } catch (error) {
        setSaveError(error instanceof Error ? error.message : String(error));
      }
    },
    [config, patchConfig],
  );

  const fallback = settings?.jobDefaults.fallbackProvider ?? null;
  const fallbackName = useMemo(() => {
    if (!fallback) return null;
    const entry = snapshot.entries?.find((candidate) => candidate.provider === fallback);
    return agentName({ provider: fallback, label: entry?.label });
  }, [fallback, snapshot.entries]);
  let quickHint = t("connections.roles.quickTasksAutomatic");
  if (quickTasks) {
    quickHint = t(
      offline ? "connections.roles.quickTasksOffline" : "connections.roles.quickTasksHint",
    );
  }

  return (
    <View style={styles.panel} testID="connections-roles">
      <View style={styles.header}>
        <Text style={styles.title} accessibilityRole="header" numberOfLines={1}>
          {t("connections.roles.title")}
        </Text>
        <Text style={styles.hint}>{t("connections.roles.hint")}</Text>
      </View>
      {rolesSupported
        ? JOB_ROLES.map((role) => (
            <RoleRow
              key={role.name}
              name={role.name}
              label={t(role.label)}
              hint={
                role.name === "worker" && fallbackName
                  ? t("connections.roles.workersFallback", { agent: fallbackName })
                  : t(role.hint)
              }
              selected={rolesQuery.data?.[role.name] ?? null}
              providers={providers}
              snapshot={snapshot}
              serverId={serverId}
              disabled={!rolesQuery.data}
              onSelect={saveRole}
            />
          ))
        : null}
      <RoleRow
        name="quick"
        label={t("connections.roles.quickTasks")}
        hint={quickHint}
        selected={quickTasks}
        providers={providers}
        snapshot={snapshot}
        serverId={serverId}
        disabled={!config}
        onSelect={saveQuickTasks}
      />
      {saveError ? <Text style={styles.error}>{saveError}</Text> : null}
    </View>
  );
}

/** "Claude Code", or "Ollama · gpt-oss:20b" when a model is picked. */
function roleLabel(
  selected: { provider: string; model?: string } | null,
  providers: Providers,
  snapshot: Snapshot,
  fallback: string,
): string {
  if (!selected?.provider) return fallback;
  const entry = snapshot.entries?.find((candidate) => candidate.provider === selected.provider);
  const provider = providers.find((candidate) => candidate.id === selected.provider);
  const name = agentName({
    provider: selected.provider,
    label: entry?.label ?? provider?.label,
  });
  if (!selected.model) return name;
  const model = entry?.models?.find((candidate) => candidate.id === selected.model);
  return `${name} · ${model?.label ?? selected.model}`;
}

function RoleRow<TName extends string>({
  name,
  label,
  hint,
  selected,
  providers,
  snapshot,
  serverId,
  disabled,
  onSelect,
}: {
  name: TName;
  label: string;
  hint: string;
  selected: { provider: string; model?: string } | null;
  providers: Providers;
  snapshot: Snapshot;
  serverId: string;
  disabled: boolean;
  onSelect: (name: TName, provider: AgentProvider, model: string) => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const handleSelect = useCallback(
    (provider: AgentProvider, model: string) => {
      setSaving(true);
      void onSelect(name, provider, model).finally(() => setSaving(false));
    },
    [name, onSelect],
  );
  const handleOpen = useCallback(
    () => snapshot.refetchIfStale(selected?.provider),
    [selected?.provider, snapshot],
  );
  const handleRetry = useCallback(
    (provider: AgentProvider) => snapshot.refresh([provider]),
    [snapshot],
  );
  const { t } = useTranslation();
  const shown = roleLabel(selected, providers, snapshot, t("connections.roles.pick"));
  const renderTrigger = useCallback(
    ({ hovered, isOpen }: { hovered: boolean; isOpen: boolean }) => (
      <View style={hovered || isOpen ? [styles.field, styles.fieldHovered] : styles.field}>
        <Text style={styles.fieldLabel} numberOfLines={1}>
          {shown}
        </Text>
        <ThemedChevron size={14} strokeWidth={2} />
      </View>
    ),
    [shown],
  );
  return (
    <View style={styles.role} testID={`connections-role-${name}`}>
      <Text style={styles.roleLabel}>{label}</Text>
      <View>
        <CombinedModelSelector
          renderTrigger={renderTrigger}
          triggerFill
          providers={providers}
          selectedProvider={selected?.provider ?? ""}
          selectedModel={selected?.model ?? ""}
          onSelect={handleSelect}
          isLoading={snapshot.isLoading || snapshot.isFetching}
          onOpen={handleOpen}
          onRetryProvider={handleRetry}
          isRetryingProvider={snapshot.isRefreshing}
          disabled={saving || disabled}
          serverId={serverId}
          desktopPlacement="bottom-start"
          desktopMinWidth={300}
        />
      </View>
      <Text style={styles.roleHint}>{hint}</Text>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  panel: {
    backgroundColor: theme.colors.surfaceCard,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.colors.border,
    overflow: "hidden",
  },
  header: {
    padding: 16,
    gap: 3,
  },
  title: {
    color: theme.colors.foreground,
    fontSize: 15 * theme.textScale,
    fontWeight: WEIGHT_SEMIBOLD,
  },
  hint: {
    color: theme.colors.foregroundSecondary,
    fontSize: 12.5 * theme.textScale,
  },
  field: {
    height: 34,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surfaceField,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  fieldHovered: {
    backgroundColor: theme.colors.surfaceCardHover,
  },
  fieldLabel: {
    flexShrink: 1,
    minWidth: 0,
    color: theme.colors.foreground,
    fontSize: 13.5 * theme.textScale,
  },
  role: {
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
  },
  roleLabel: {
    color: theme.colors.foregroundSecondary,
    fontSize: 12.5 * theme.textScale,
  },
  roleHint: {
    color: theme.colors.foregroundMuted,
    fontSize: 12 * theme.textScale,
  },
  error: {
    color: theme.colors.statusDanger,
    fontSize: 12.5 * theme.textScale,
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
}));
