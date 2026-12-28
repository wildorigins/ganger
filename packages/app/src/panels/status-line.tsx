import { useEffect, useMemo } from "react";
import { Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import type { Theme } from "@/styles/theme";
import { useFetchQuery } from "@/data/query";
import { useHostRuntimeClient } from "@/runtime/host-runtime";
import { useSessionStore } from "@/stores/session-store";
import { parseAnsi, type AnsiSegment } from "@/utils/ansi";

const ANSI_COLORS = [
  "black",
  "red",
  "green",
  "yellow",
  "blue",
  "magenta",
  "cyan",
  "white",
  "brightBlack",
  "brightRed",
  "brightGreen",
  "brightYellow",
  "brightBlue",
  "brightMagenta",
  "brightCyan",
  "brightWhite",
] as const satisfies readonly (keyof Theme["colors"]["terminal"])[];

function resolveColor(theme: Theme, color: AnsiSegment["color"]): string {
  if (typeof color === "string") return color;
  const name = color === undefined ? undefined : ANSI_COLORS[color];
  return name ? theme.colors.terminal[name] : theme.colors.foregroundMuted;
}

function Segment({ theme, segment }: { theme?: Theme; segment: AnsiSegment }) {
  const style = useMemo(
    () =>
      theme && {
        color: resolveColor(theme, segment.color),
        fontWeight: segment.bold ? theme.fontWeight.medium : theme.fontWeight.normal,
        opacity: segment.dim ? 0.7 : 1,
      },
    [segment, theme],
  );
  return <Text style={style}>{segment.text}</Text>;
}

const themeMapping = (theme: Theme) => ({ theme });
const ThemedSegment = withUnistyles(Segment, themeMapping);

function StatusLineText({ text }: { text: string }) {
  const segments = useMemo(() => {
    let at = 0;
    return parseAnsi(text).map((segment) => {
      const key = String(at);
      at += segment.text.length;
      return { key, segment };
    });
  }, [text]);
  return (
    <View style={styles.container} testID="status-line">
      <Text style={styles.text} numberOfLines={3}>
        {segments.map(({ key, segment }) => (
          <ThemedSegment key={key} segment={segment} />
        ))}
      </Text>
    </View>
  );
}

/** The status line the user set for Claude Code's terminal, asked for again as the chat moves. */
export function StatusLine({ serverId, agentId }: { serverId: string; agentId: string }) {
  const client = useHostRuntimeClient(serverId);
  // Everything a status line can show changes with one of these.
  const moment = useSessionStore((state) => {
    const agent = state.sessions[serverId]?.agents?.get(agentId);
    if (!agent?.capabilities?.supportsStatusLine) return null;
    const { status, model, currentModeId, thinkingOptionId, lastUsage } = agent;
    return [status, model, currentModeId, thinkingOptionId, lastUsage?.contextWindowUsedTokens]
      .map(String)
      .join("|");
  });
  const { data, refetch } = useFetchQuery({
    queryKey: ["agentStatusLine", serverId, agentId],
    queryFn: async () => (await client?.getAgentStatusLine(agentId)) ?? null,
    enabled: client !== null && moment !== null,
    dataShape: "value",
    staleTimeMs: 0,
    retry: false,
    refetchInterval: ({ state }) => {
      const seconds = state.data?.refreshSeconds;
      return seconds ? Math.max(1, seconds) * 1000 : false;
    },
  });
  // The last line stays up while the next one is worked out.
  useEffect(() => {
    if (client && moment !== null) void refetch();
  }, [client, moment, refetch]);
  const text = moment === null ? "" : (data?.text ?? "");
  return text ? <StatusLineText text={text} /> : null;
}

const styles = StyleSheet.create((theme) => ({
  container: {
    width: "100%",
    maxWidth: theme.contentMaxWidth,
    marginHorizontal: "auto",
    paddingHorizontal: theme.spacing[6],
    paddingTop: theme.spacing[1],
    paddingBottom: theme.spacing[3],
  },
  text: {
    color: theme.colors.foregroundMuted,
    fontFamily: theme.fontFamily.mono,
    fontSize: theme.fontSize.sm,
  },
}));
