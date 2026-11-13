import { useTranslation } from "react-i18next";
import type { LocalModelRuntimePayload } from "@ganger/protocol/messages";
import { useFetchQuery } from "@/data/query";
import { useHostFeature } from "@/runtime/host-features";
import { useHostRuntimeClient, useHostRuntimeIsConnected } from "@/runtime/host-runtime";

export function localModelRuntimesQueryKey(serverId: string) {
  return ["local-model-runtimes", serverId] as const;
}

/** Model servers on the host PC. The daemon only asks 127.0.0.1, so nothing leaves the PC. */
export function useLocalModelRuntimes(serverId: string): {
  supported: boolean;
  runtimes: LocalModelRuntimePayload[] | null;
  isLoading: boolean;
  refresh: () => void;
} {
  const { t } = useTranslation();
  const client = useHostRuntimeClient(serverId);
  const isConnected = useHostRuntimeIsConnected(serverId);
  const supported = useHostFeature(serverId, "apiKeyConnections");
  const query = useFetchQuery({
    queryKey: localModelRuntimesQueryKey(serverId),
    queryFn: async () => {
      if (!client) throw new Error(t("workspace.terminal.hostDisconnected"));
      return client.listLocalModelRuntimes();
    },
    enabled: supported && Boolean(client && isConnected),
    dataShape: "list",
    staleTimeMs: 15_000,
    retry: false,
  });
  return {
    supported,
    runtimes: query.data ?? null,
    isLoading: supported && query.isPending,
    refresh: () => {
      void query.refetch();
    },
  };
}
