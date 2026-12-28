import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import type { ClaudeMcpServer, ClaudeMcpState } from "@ganger/protocol/claude-mcp";
import { useFetchQuery } from "@/data/query";
import { egressQueryKey } from "@/network/use-egress";
import { useHostFeature } from "@/runtime/host-features";
import { useHostRuntimeClient, useHostRuntimeIsConnected } from "@/runtime/host-runtime";
import { openExternalUrl } from "@/utils/open-external-url";
import { CLAUDE_CONNECTORS_URL, isSettling } from "./claude-mcp-view";

/** While a server starts or waits for the browser. */
const WATCH_MS = 2_000;

export interface ClaudeMcpControls {
  supported: boolean;
  state: ClaudeMcpState | null;
  error: string | null;
  refreshing: boolean;
  /** The server being changed, while the host does it. */
  pendingServer: string | null;
  refresh: () => Promise<void>;
  setEnabled: (server: ClaudeMcpServer, enabled: boolean) => Promise<void>;
  allow: (server: ClaudeMcpServer) => Promise<void>;
  signIn: (server: ClaudeMcpServer) => Promise<void>;
}

/** The MCP servers Claude Code has for the project in `cwd`, read from Claude Code itself. */
export function useClaudeMcp(serverId: string, cwd: string, enabled: boolean): ClaudeMcpControls {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const client = useHostRuntimeClient(serverId);
  const isConnected = useHostRuntimeIsConnected(serverId);
  const supported = useHostFeature(serverId, "claudeMcp");
  const [refreshing, setRefreshing] = useState(false);
  const [pendingServer, setPendingServer] = useState<string | null>(null);
  const [changeError, setChangeError] = useState<string | null>(null);

  const query = useFetchQuery({
    queryKey: ["claude-mcp", serverId, cwd],
    queryFn: async () => {
      if (!client) throw new Error(t("workspace.terminal.hostDisconnected"));
      const result = await client.getClaudeMcpState({ cwd });
      if (!result.state) throw new Error(result.error ?? "");
      return result.state;
    },
    enabled: enabled && supported && Boolean(client && isConnected),
    dataShape: "value",
    staleTimeMs: 30_000,
    refetchInterval: ({ state }) => (isSettling(state.data) ? WATCH_MS : false),
    retry: false,
  });

  const run = useCallback(
    async (change: () => Promise<{ state: ClaudeMcpState | null; error: string | null }>) => {
      setChangeError(null);
      try {
        const result = await change();
        if (result.state) queryClient.setQueryData(["claude-mcp", serverId, cwd], result.state);
        setChangeError(result.error);
      } catch (error) {
        setChangeError(error instanceof Error ? error.message : String(error));
      }
    },
    [cwd, queryClient, serverId],
  );

  const refresh = useCallback(async () => {
    if (!client) return;
    setRefreshing(true);
    await run(() => client.getClaudeMcpState({ cwd, refresh: true }));
    setRefreshing(false);
  }, [client, cwd, run]);

  const setEnabled = useCallback(
    async (server: ClaudeMcpServer, next: boolean) => {
      if (!client) return;
      setPendingServer(server.name);
      await run(() => client.setClaudeMcpServerEnabled({ cwd, name: server.name, enabled: next }));
      setPendingServer(null);
    },
    [client, cwd, run],
  );

  const allow = useCallback(
    async (server: ClaudeMcpServer) => {
      if (!client) return;
      setPendingServer(server.name);
      await run(async () => {
        for (const host of server.blockedHosts) {
          const result = await client.setEgressHost({ host, enabled: true });
          if (result.egress) queryClient.setQueryData(egressQueryKey(serverId), result.egress);
          if (result.error) return { state: null, error: result.error };
        }
        return client.getClaudeMcpState({ cwd, refresh: true });
      });
      setPendingServer(null);
    },
    [client, cwd, queryClient, run, serverId],
  );

  const signIn = useCallback(
    async (server: ClaudeMcpServer) => {
      if (server.origin === "claude_ai") {
        await openExternalUrl(CLAUDE_CONNECTORS_URL);
        return;
      }
      if (!client) return;
      setPendingServer(server.name);
      await run(async () => {
        const { url, error } = await client.startClaudeMcpSignIn({ cwd, name: server.name });
        if (error) return { state: null, error };
        if (url) await openExternalUrl(url);
        return client.getClaudeMcpState({ cwd });
      });
      setPendingServer(null);
    },
    [client, cwd, run],
  );

  return {
    supported,
    state: query.data ?? null,
    error: changeError ?? query.error?.message ?? null,
    refreshing,
    pendingServer,
    refresh,
    setEnabled,
    allow,
    signIn,
  };
}
