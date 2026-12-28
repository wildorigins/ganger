import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import { useShallow } from "zustand/shallow";
import { useFetchQuery } from "@/data/query";
import { useHostFeature } from "@/runtime/host-features";
import { useHostRuntimeClient } from "@/runtime/host-runtime";
import { StatusBar } from "@/shell/status-bar";
import { useHeaderLimit } from "@/shell/use-header-limit";
import { useSessionStore } from "@/stores/session-store";

/** Asking starts Claude Code for a moment, and the servers of a project seldom change. */
const MCP_FRESH_MS = 10 * 60_000;

function useConnectedServers(serverId: string, cwd: string | null): number | null {
  const client = useHostRuntimeClient(serverId);
  const supported = useHostFeature(serverId, "claudeMcp");
  const { data } = useFetchQuery({
    queryKey: ["claude-mcp", serverId, cwd],
    queryFn: async () => (cwd ? ((await client?.getClaudeMcpState({ cwd }))?.state ?? null) : null),
    enabled: client !== null && supported && cwd !== null,
    dataShape: "value",
    staleTimeMs: MCP_FRESH_MS,
    retry: false,
  });
  return data ? data.servers.filter((server) => server.status === "connected").length : null;
}

/** The end of the Terminal look's status line: where the chat works, its servers and the limit. */
export function TerminalStatus({ serverId, agentId }: { serverId: string; agentId: string }) {
  const { t } = useTranslation();
  const place = useSessionStore(
    useShallow((state) => {
      const agent = state.sessions[serverId]?.agents?.get(agentId);
      return {
        project: agent?.projectPlacement?.projectName ?? null,
        branch: agent?.projectPlacement?.checkout.currentBranch ?? null,
        cwd: agent?.provider === "claude" ? agent.cwd : null,
      };
    }),
  );
  const servers = useConnectedServers(serverId, place.cwd);
  const limit = useHeaderLimit();
  return (
    <View style={styles.row} testID="terminal-status">
      {place.project ? (
        <>
          <StatusBar />
          <Text numberOfLines={1} style={[styles.text, styles.place]}>
            {place.branch ? `${place.project} ⎇ ${place.branch}` : place.project}
          </Text>
        </>
      ) : null}
      {servers ? (
        <>
          <StatusBar />
          <Text numberOfLines={1} style={styles.text}>
            {t("job.chat.mcpServers", { count: servers })}
          </Text>
        </>
      ) : null}
      {limit ? (
        <>
          <StatusBar />
          <Text numberOfLines={1} style={styles.text}>
            {limit}
          </Text>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  row: {
    minWidth: 0,
    flexShrink: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  text: {
    flexShrink: 0,
    fontSize: 11.5 * theme.textScale,
    color: theme.colors.foregroundMuted,
  },
  place: {
    flexShrink: 1,
    minWidth: 0,
  },
}));
