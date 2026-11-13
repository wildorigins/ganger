import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import type { AgentProvider } from "@ganger/protocol/agent-types";
import { CombinedModelSelector } from "@/components/combined-model-selector";
import { useDaemonConfig } from "@/hooks/use-daemon-config";
import { useProvidersSnapshot } from "@/hooks/use-providers-snapshot";
import { buildSelectableProviderSelectorProviders } from "@/provider-selection/provider-selection";
import { listApiConnections } from "./api-connections";
import { PagePanel } from "./page-parts";

/**
 * "Who does what": the model each kind of work goes to. Quick tasks (commit
 * messages, titles and summaries) is the daemon's metadata generation setting.
 */
export function QuickTasksPanel({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const { config, patchConfig } = useDaemonConfig(serverId);
  const snapshot = useProvidersSnapshot(serverId);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const providers = useMemo(
    () => buildSelectableProviderSelectorProviders(snapshot.entries),
    [snapshot.entries],
  );
  const configured = config?.metadataGeneration.providers[0] ?? null;
  const offline = useMemo(
    () =>
      configured !== null &&
      listApiConnections(config).some(
        (connection) =>
          connection.kind === "local" && connection.providerId === configured.provider,
      ),
    [config, configured],
  );

  const handleSelect = useCallback(
    async (provider: AgentProvider, model: string) => {
      setIsSaving(true);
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
      } finally {
        setIsSaving(false);
      }
    },
    [config, patchConfig],
  );
  const handleSelectSync = useCallback(
    (provider: AgentProvider, model: string) => {
      void handleSelect(provider, model);
    },
    [handleSelect],
  );
  const handleOpen = useCallback(
    () => snapshot.refetchIfStale(configured?.provider),
    [configured?.provider, snapshot],
  );
  const handleRetry = useCallback(
    (provider: AgentProvider) => snapshot.refresh([provider]),
    [snapshot],
  );

  return (
    <PagePanel
      title={t("connections.roles.title")}
      hint={t("connections.roles.hint")}
      testID="connections-roles"
    >
      <View style={styles.role}>
        <Text style={styles.roleLabel}>{t("connections.roles.quickTasks")}</Text>
        <CombinedModelSelector
          providers={providers}
          selectedProvider={configured?.provider ?? ""}
          selectedModel={configured?.model ?? ""}
          onSelect={handleSelectSync}
          isLoading={snapshot.isLoading || snapshot.isFetching}
          onOpen={handleOpen}
          onRetryProvider={handleRetry}
          isRetryingProvider={snapshot.isRefreshing}
          disabled={isSaving || !config}
          serverId={serverId}
          desktopPlacement="bottom-start"
          desktopMinWidth={300}
        />
        <Text style={styles.roleHint}>
          {configured
            ? t(
                offline
                  ? "connections.roles.quickTasksOffline"
                  : "connections.roles.quickTasksHint",
              )
            : t("connections.roles.quickTasksAutomatic")}
        </Text>
        {saveError ? <Text style={styles.error}>{saveError}</Text> : null}
      </View>
    </PagePanel>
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
  roleHint: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  error: {
    color: theme.colors.statusDanger,
    fontSize: theme.fontSize.sm,
  },
}));
