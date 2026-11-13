import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import type { EgressStatePayload } from "@ganger/protocol/messages";
import { useFetchQuery } from "@/data/query";
import { useHostFeature } from "@/runtime/host-features";
import { useHostRuntimeClient, useHostRuntimeIsConnected } from "@/runtime/host-runtime";

export function egressQueryKey(serverId: string) {
  return ["daemon-egress", serverId] as const;
}

const REFRESH_MS = 10_000;

export interface EgressControls {
  supported: boolean;
  egress: EgressStatePayload | null;
  loadError: string | null;
  /** The address being changed, while the daemon saves it. */
  pendingHost: string | null;
  changeError: string | null;
  setHost: (host: string, enabled: boolean) => Promise<boolean>;
}

/** What agents may reach and today's counts, read again every few seconds while shown. */
export function useEgress(serverId: string): EgressControls {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const client = useHostRuntimeClient(serverId);
  const isConnected = useHostRuntimeIsConnected(serverId);
  const supported = useHostFeature(serverId, "agentEgress");
  const [pendingHost, setPendingHost] = useState<string | null>(null);
  const [changeError, setChangeError] = useState<string | null>(null);

  const query = useFetchQuery({
    queryKey: egressQueryKey(serverId),
    queryFn: async () => {
      if (!client) throw new Error(t("workspace.terminal.hostDisconnected"));
      return client.getEgress();
    },
    enabled: supported && Boolean(client && isConnected),
    dataShape: "value",
    staleTimeMs: REFRESH_MS,
    refetchInterval: REFRESH_MS,
    retry: 1,
  });

  const setHost = useCallback(
    async (host: string, enabled: boolean) => {
      if (!client) return false;
      setPendingHost(host);
      setChangeError(null);
      try {
        const result = await client.setEgressHost({ host, enabled });
        if (result.egress) queryClient.setQueryData(egressQueryKey(serverId), result.egress);
        setChangeError(result.error);
        return result.error === null;
      } catch (error) {
        setChangeError(error instanceof Error ? error.message : String(error));
        return false;
      } finally {
        setPendingHost(null);
      }
    },
    [client, queryClient, serverId],
  );

  return {
    supported,
    egress: query.data ?? null,
    loadError: query.error ? query.error.message : null,
    pendingHost,
    changeError,
    setHost,
  };
}
