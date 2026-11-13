import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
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
import { listApiConnections } from "./api-connections";
import { PagePanel } from "./page-parts";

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

  let quickHint = t("connections.roles.quickTasksAutomatic");
  if (quickTasks) {
    quickHint = t(
      offline ? "connections.roles.quickTasksOffline" : "connections.roles.quickTasksHint",
    );
  }

  return (
    <PagePanel
      title={t("connections.roles.title")}
      hint={t("connections.roles.hint")}
      testID="connections-roles"
    >
      {rolesSupported
        ? JOB_ROLES.map((role) => (
            <RoleRow
              key={role.name}
              name={role.name}
              label={t(role.label)}
              hint={t(role.hint)}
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
    </PagePanel>
  );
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
  return (
    <View style={styles.role} testID={`connections-role-${name}`}>
      <Text style={styles.roleLabel}>{label}</Text>
      <View style={styles.selector}>
        <CombinedModelSelector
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
  role: {
    gap: theme.spacing[2],
    paddingHorizontal: theme.spacing[4],
    paddingTop: theme.spacing[3],
    paddingBottom: theme.spacing[4],
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
  },
  roleLabel: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.medium,
  },
  selector: {
    alignSelf: "stretch",
    borderRadius: theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface2,
    paddingHorizontal: theme.spacing[1],
  },
  roleHint: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  error: {
    color: theme.colors.statusDanger,
    fontSize: theme.fontSize.sm,
    paddingHorizontal: theme.spacing[4],
    paddingBottom: theme.spacing[3],
  },
}));
