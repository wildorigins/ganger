import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import type {
  SettingsPagesPatch,
  SettingsPagesState,
  StorageUsage,
} from "@ganger/protocol/settings-pages";
import { useFetchQuery } from "@/data/query";
import { useHostFeature } from "@/runtime/host-features";
import { useHostRuntimeClient, useHostRuntimeIsConnected } from "@/runtime/host-runtime";

export function settingsPagesQueryKey(serverId: string) {
  return ["settings-pages", serverId] as const;
}

export function storageUsageQueryKey(serverId: string) {
  return ["storage-usage", serverId] as const;
}

export interface SettingsPagesControls {
  supported: boolean;
  settings: SettingsPagesState | null;
  loadError: string | null;
  saving: boolean;
  saveError: string | null;
  /** Saves a change; the page shows it at once and goes back if the host refuses it. */
  save: (patch: SettingsPagesPatch) => Promise<boolean>;
}

/** Job defaults, MCP servers and clean-up rules, kept on the host. */
export function useSettingsPages(serverId: string): SettingsPagesControls {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const client = useHostRuntimeClient(serverId);
  const isConnected = useHostRuntimeIsConnected(serverId);
  const supported = useHostFeature(serverId, "settingsPages");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const query = useFetchQuery({
    queryKey: settingsPagesQueryKey(serverId),
    queryFn: async () => {
      if (!client) throw new Error(t("workspace.terminal.hostDisconnected"));
      return client.getSettingsPages();
    },
    enabled: supported && Boolean(client && isConnected),
    dataShape: "value",
    staleTimeMs: 15_000,
  });

  const save = useCallback(
    async (patch: SettingsPagesPatch) => {
      if (!client) return false;
      const key = settingsPagesQueryKey(serverId);
      const previous = queryClient.getQueryData<SettingsPagesState>(key);
      if (previous) queryClient.setQueryData(key, applyPatch(previous, patch));
      setSaving(true);
      setSaveError(null);
      try {
        const result = await client.setSettingsPages(patch);
        queryClient.setQueryData(key, result.settings);
        setSaveError(result.error);
        return result.error === null;
      } catch (error) {
        if (previous) queryClient.setQueryData(key, previous);
        setSaveError(error instanceof Error ? error.message : String(error));
        return false;
      } finally {
        setSaving(false);
      }
    },
    [client, queryClient, serverId],
  );

  let loadError: string | null = null;
  if (!supported) loadError = t("settingsPages.updateHost");
  else if (query.error) loadError = query.error.message;

  return {
    supported,
    settings: query.data ?? null,
    loadError,
    saving,
    saveError,
    save,
  };
}

/** The settings as they will be once the host saves a change, for showing it straight away. */
export function applyPatch(
  current: SettingsPagesState,
  patch: SettingsPagesPatch,
): SettingsPagesState {
  return {
    jobDefaults: patch.jobDefaults
      ? {
          ...current.jobDefaults,
          ...patch.jobDefaults,
          permissions: { ...current.jobDefaults.permissions, ...patch.jobDefaults.permissions },
          limits: { ...current.jobDefaults.limits, ...patch.jobDefaults.limits },
        }
      : current.jobDefaults,
    mcpServers: patch.mcpServers ?? current.mcpServers,
    claudeMcp:
      patch.claudeMcp && current.claudeMcp
        ? { ...current.claudeMcp, ...patch.claudeMcp }
        : current.claudeMcp,
    cleanup: patch.cleanup ? { ...current.cleanup, ...patch.cleanup } : current.cleanup,
  };
}

export interface StorageControls {
  usage: StorageUsage | null;
  loadError: string | null;
  cleaning: boolean;
  cleanUp: () => Promise<{ freedBytes: number; removed: number; error: string | null } | null>;
}

/** What Ganger stores on the host, measured when the page opens. */
export function useStorageUsage(serverId: string): StorageControls {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const client = useHostRuntimeClient(serverId);
  const isConnected = useHostRuntimeIsConnected(serverId);
  const supported = useHostFeature(serverId, "settingsPages");
  const [cleaning, setCleaning] = useState(false);
  const query = useFetchQuery({
    queryKey: storageUsageQueryKey(serverId),
    queryFn: async () => {
      if (!client) throw new Error(t("workspace.terminal.hostDisconnected"));
      return client.getStorageUsage();
    },
    enabled: supported && Boolean(client && isConnected),
    dataShape: "value",
    staleTimeMs: 60_000,
  });
  const cleanUp = useCallback(async () => {
    if (!client) return null;
    setCleaning(true);
    try {
      const result = await client.cleanUpStorage();
      queryClient.setQueryData(storageUsageQueryKey(serverId), result.usage);
      return { freedBytes: result.freedBytes, removed: result.removed, error: result.error };
    } catch (error) {
      return {
        freedBytes: 0,
        removed: 0,
        error: error instanceof Error ? error.message : String(error),
      };
    } finally {
      setCleaning(false);
    }
  }, [client, queryClient, serverId]);
  let loadError: string | null = null;
  if (!supported) loadError = t("settingsPages.updateHost");
  else if (query.error) loadError = query.error.message;
  return { usage: query.data ?? null, loadError, cleaning, cleanUp };
}

/** Starts Ollama or LM Studio on the host when it is installed but not running. */
export function useStartLocalRuntime(serverId: string): {
  supported: boolean;
  starting: string | null;
  run: (runtimeId: string) => Promise<string | null>;
} {
  const client = useHostRuntimeClient(serverId);
  const supported = useHostFeature(serverId, "settingsPages");
  const [starting, setStarting] = useState<string | null>(null);
  const run = useCallback(
    async (runtimeId: string) => {
      if (!client) return null;
      setStarting(runtimeId);
      try {
        const result = await client.startLocalModelRuntime(runtimeId);
        return result.error;
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      } finally {
        setStarting(null);
      }
    },
    [client],
  );
  return { supported, starting, run };
}
