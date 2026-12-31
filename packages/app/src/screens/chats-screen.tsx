import { useMutation, useQueryClient } from "@tanstack/react-query";
import { MessageSquarePlus } from "lucide-react-native";
import { memo, useCallback, useMemo, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import type { FetchRecentProviderSessionEntry } from "@ganger/client/internal/daemon-client";
import { CHAT_LABEL, isChatAgent } from "@ganger/protocol/agent-labels";
import { WorkMark } from "@/motion/work-mark";
import { ToneDot } from "@/board/board-card";
import { useBoard } from "@/board/use-board";
import { PillButton as SmallPill } from "@/board/pill-button";
import { CompactHeader } from "@/components/headers/compact-header";
import { resolveProvidersToFetch } from "@/components/import-session-sheet-view-model";
import { PressHighlight } from "@/components/ui/press-highlight";
import { agentNameFor } from "@ganger/protocol/agent-names";
import { useShellHostId } from "@/connections/shell-page";
import { useIsCompactFormFactor } from "@/constants/layout";
import { useToast } from "@/contexts/toast-context";
import type { AggregatedAgent } from "@/hooks/use-aggregated-agents";
import { useArchiveAgent } from "@/hooks/use-archive-agent";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useOpenProject } from "@/hooks/use-open-project";
import { useProvidersSnapshot } from "@/hooks/use-providers-snapshot";
import { useTimeAgo } from "@/hooks/use-time-ago";
import { useFetchQuery } from "@/data/query";
import { PageHeader, PillButton, SearchBox } from "@/pages/page-kit";
import { useHostRuntimeClient, useHostRuntimeIsConnected } from "@/runtime/host-runtime";
import { WEIGHT_MEDIUM } from "@/shell/frame-type";
import { agentTab } from "@/shell/tabs/model";
import { openShellTab } from "@/shell/tabs/routes";
import type { ShellTabStatus } from "@/shell/tabs/tab-status";
import { useShellTabInfos } from "@/shell/tabs/tab-strip";
import { useNewChat } from "@/shell/tabs/use-tab-actions";
import { toErrorMessage } from "@/utils/error-messages";

const SEARCH_DELAY_MS = 250;
const SESSION_LIMIT = 25;

export function chatsFrom(agents: readonly AggregatedAgent[], query: string): AggregatedAgent[] {
  const needle = query.trim().toLowerCase();
  return agents
    .filter(
      (agent) =>
        !agent.archivedAt &&
        isChatAgent(agent.labels) &&
        `${agent.title ?? ""} ${agent.projectPlacement?.projectName ?? ""}`
          .toLowerCase()
          .includes(needle),
    )
    .sort((a, b) => b.lastActivityAt.getTime() - a.lastActivityAt.getTime());
}

/** One line of either list: a name, where it lives, which agent, and when it was last used. */
function Row({
  title,
  place,
  agent,
  at,
  status = null,
  busy = false,
  first,
  compact,
  onPress,
  testID,
  children,
}: {
  title: string;
  place: string;
  agent: string;
  at: Date;
  status?: ShellTabStatus;
  busy?: boolean;
  first: boolean;
  compact: boolean;
  onPress: () => void;
  testID: string;
  /** What else the row can do. The space is kept without it, so both lists line up on a wide screen. */
  children?: React.ReactNode;
}) {
  const [hovered, setHovered] = useState(false);
  const hoverIn = useCallback(() => setHovered(true), []);
  const hoverOut = useCallback(() => setHovered(false), []);
  const when = useTimeAgo(at);
  return (
    <View style={[styles.rowFrame, !first && styles.rowDivider, hovered && styles.rowHovered]}>
      <PressHighlight
        accessibilityRole="link"
        accessibilityLabel={title}
        onPress={onPress}
        onHoverIn={hoverIn}
        onHoverOut={hoverOut}
        disabled={busy}
        style={[styles.row, busy && styles.rowBusy]}
        testID={testID}
      >
        <View style={styles.mark}>
          <WorkMark working={status === "working"} rest={status ?? ""} size={14}>
            {status === "needs-you" ? <ToneDot tone="danger" /> : null}
          </WorkMark>
        </View>
        <Text numberOfLines={1} style={styles.rowTitle}>
          {title}
        </Text>
        {compact ? null : (
          <>
            <Text numberOfLines={1} style={[styles.rowText, styles.rowPlace]}>
              {place}
            </Text>
            <Text numberOfLines={1} style={[styles.rowText, styles.rowAgent]}>
              {agent}
            </Text>
          </>
        )}
        <Text
          numberOfLines={1}
          style={[styles.rowText, styles.rowTime, compact && styles.rowTimeCompact]}
        >
          {when}
        </Text>
      </PressHighlight>
      {compact && !children ? null : <View style={styles.action}>{children}</View>}
    </View>
  );
}

const ChatRow = memo(function ChatRow({
  agent,
  first,
  compact,
}: {
  agent: AggregatedAgent;
  first: boolean;
  compact: boolean;
}) {
  const { t } = useTranslation();
  const { entries } = useProvidersSnapshot(agent.serverId);
  const { archiveAgent, isArchivingAgent } = useArchiveAgent();
  const connected = useHostRuntimeIsConnected(agent.serverId);
  const tab = useMemo(() => agentTab(agent.serverId, agent.id), [agent.id, agent.serverId]);
  const tabs = useMemo(() => [tab], [tab]);
  const status = useShellTabInfos(tabs)[0]?.status ?? null;
  const open = useCallback(() => openShellTab(tab), [tab]);
  const archive = useCallback(
    () => void archiveAgent({ serverId: agent.serverId, agentId: agent.id }),
    [agent.id, agent.serverId, archiveAgent],
  );
  return (
    <Row
      title={agent.title?.trim() || t("tabs.untitled")}
      place={agent.projectPlacement?.projectName ?? agent.cwd}
      agent={agentNameFor(agent.provider, entries)}
      at={agent.lastActivityAt}
      status={status === "working" && !connected ? null : status}
      first={first}
      compact={compact}
      onPress={open}
      testID="chats-row"
    >
      <SmallPill
        label={t("chats.archive")}
        height={28}
        onPress={archive}
        busy={isArchivingAgent({ serverId: agent.serverId, agentId: agent.id })}
      />
    </Row>
  );
});

/** Sessions the agents have on this host that Ganger does not have yet. */
function useTerminalSessions(serverId: string | null, query: string) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const client = useHostRuntimeClient(serverId ?? "");
  const isConnected = useHostRuntimeIsConnected(serverId ?? "");
  const { entries } = useProvidersSnapshot(serverId);
  const openProject = useOpenProject(serverId);
  const providers = useMemo(() => resolveProvidersToFetch(true, entries) ?? [], [entries]);
  const key = useMemo(() => ["chats-terminal-sessions", serverId], [serverId]);
  const sessions = useFetchQuery({
    dataShape: "list",
    staleTimeMs: 10_000,
    queryKey: [...key, query, providers],
    enabled: Boolean(client) && isConnected && providers.length > 0,
    queryFn: async () => {
      if (!client) throw new Error(t("workspace.terminal.hostDisconnected"));
      const found = await client.fetchRecentProviderSessions({
        providers,
        limit: SESSION_LIMIT,
        ...(query ? { query } : {}),
      });
      return found.entries;
    },
  });
  const {
    mutate: open,
    variables,
    isPending,
  } = useMutation({
    mutationFn: async (entry: FetchRecentProviderSessionEntry) => {
      if (!client || !serverId) throw new Error(t("workspace.terminal.hostDisconnected"));
      const project = await openProject(entry.cwd);
      if (!project.ok) throw new Error(project.error ?? t("chats.folderMissing"));
      return client.importAgent({
        providerId: entry.providerId,
        providerHandleId: entry.providerHandleId,
        cwd: entry.cwd,
        labels: { [CHAT_LABEL]: "1" },
      });
    },
    onSuccess: (agent) => {
      if (serverId) openShellTab(agentTab(serverId, agent.id));
      void queryClient.invalidateQueries({ queryKey: key });
    },
    onError: (error) => toast.error(toErrorMessage(error)),
  });
  return {
    sessions: sessions.data ?? [],
    isLoading: sessions.isLoading,
    error: sessions.error ? toErrorMessage(sessions.error) : null,
    open,
    openingId: isPending ? variables.providerHandleId : null,
  };
}

const SessionRow = memo(function SessionRow({
  entry,
  first,
  compact,
  busy,
  onOpen,
}: {
  entry: FetchRecentProviderSessionEntry;
  first: boolean;
  compact: boolean;
  busy: boolean;
  onOpen: (entry: FetchRecentProviderSessionEntry) => void;
}) {
  const { t } = useTranslation();
  const open = useCallback(() => onOpen(entry), [entry, onOpen]);
  const at = useMemo(() => new Date(entry.lastActivityAt), [entry.lastActivityAt]);
  return (
    <Row
      title={entry.title ?? entry.firstPromptPreview ?? t("tabs.untitled")}
      place={entry.cwd}
      agent={agentNameFor(entry.providerId, [
        { provider: entry.providerId, label: entry.providerLabel },
      ])}
      at={at}
      status={busy ? "working" : null}
      busy={busy}
      first={first}
      compact={compact}
      onPress={open}
      testID="chats-session-row"
    />
  );
});

function Section({
  title,
  empty,
  children,
}: {
  title: string;
  /** Says why the list is empty, in place of the list. */
  empty: string | null;
  children: React.ReactNode;
}) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle} accessibilityRole="header">
        {title}
      </Text>
      <View style={styles.table}>
        {empty ? <Text style={styles.empty}>{empty}</Text> : children}
      </View>
    </View>
  );
}

/** Conversations that are not jobs, and the ones started in a terminal that can be opened here. */
export function ChatsScreen() {
  const { t } = useTranslation();
  const isCompact = useIsCompactFormFactor();
  const serverId = useShellHostId();
  const { agents, isInitialLoad } = useBoard();
  const [rawQuery, setQuery] = useState("");
  const query = useDebouncedValue(rawQuery, SEARCH_DELAY_MS).trim();
  const chats = useMemo(() => chatsFrom(agents, query), [agents, query]);
  const terminal = useTerminalSessions(serverId, query);
  const newChat = useNewChat();
  let noChats: string | null = null;
  if (chats.length === 0) {
    if (isInitialLoad) noChats = t("common.states.loading");
    else noChats = t(query ? "chats.noMatches" : "chats.empty");
  }
  let noSessions: string | null = null;
  if (terminal.sessions.length === 0) {
    if (terminal.isLoading) noSessions = t("common.states.loading");
    else noSessions = terminal.error ?? t(query ? "chats.noMatches" : "chats.noSessions");
  }
  const newChatButton = useMemo(
    () => (
      <PillButton
        primary
        label={t("tabs.newChat")}
        icon={MessageSquarePlus}
        onPress={newChat}
        testID="chats-new"
      />
    ),
    [newChat, t],
  );
  return (
    <View style={styles.root} testID="chats-screen">
      {isCompact ? <CompactHeader navigation="menu" title={t("shell.rail.chats")} /> : null}
      <ScrollView contentContainerStyle={[styles.page, isCompact && styles.pageCompact]}>
        <PageHeader
          title={t("shell.rail.chats")}
          subtitle={t("chats.subtitle")}
          showTitle={!isCompact}
          action={newChatButton}
        />
        <SearchBox
          placeholder={t("chats.search")}
          accessibilityLabel={t("chats.search")}
          onChangeText={setQuery}
          testID="chats-search"
        />
        <Section title={t("chats.inGanger")} empty={noChats}>
          {chats.map((agent, index) => (
            <ChatRow
              key={`${agent.serverId}:${agent.id}`}
              agent={agent}
              first={index === 0}
              compact={isCompact}
            />
          ))}
        </Section>
        <Section title={t("chats.fromTerminal")} empty={noSessions}>
          {terminal.sessions.map((entry, index) => (
            <SessionRow
              key={`${entry.providerId}:${entry.providerHandleId}`}
              entry={entry}
              first={index === 0}
              compact={isCompact}
              busy={terminal.openingId === entry.providerHandleId}
              onOpen={terminal.open}
            />
          ))}
        </Section>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  root: {
    flex: 1,
    minWidth: 0,
    backgroundColor: theme.colors.surface0,
  },
  page: {
    paddingVertical: 24,
    paddingHorizontal: 36,
    gap: 18,
  },
  pageCompact: {
    paddingVertical: theme.spacing[3],
    paddingHorizontal: theme.spacing[4],
  },
  section: {
    gap: 8,
  },
  sectionTitle: {
    fontSize: 12.5 * theme.textScale,
    fontWeight: WEIGHT_MEDIUM,
    color: theme.colors.foregroundMuted,
  },
  table: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.colors.border,
    overflow: "hidden",
  },
  rowFrame: {
    flexDirection: "row",
    alignItems: "center",
    paddingRight: 14,
  },
  row: {
    flex: 1,
    minWidth: 0,
    height: 46,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
  },
  rowBusy: {
    opacity: 0.6,
  },
  rowDivider: {
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
  },
  rowHovered: {
    backgroundColor: theme.colors.surfaceCardHover,
  },
  mark: {
    width: 13,
    alignItems: "center",
  },
  rowTitle: {
    flexGrow: 2.4,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: 0,
    fontSize: 13 * theme.textScale,
    fontWeight: WEIGHT_MEDIUM,
    color: theme.colors.foreground,
  },
  rowText: {
    fontSize: 13 * theme.textScale,
    color: theme.colors.foregroundSecondary,
  },
  rowPlace: {
    flexGrow: 1.4,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: 0,
  },
  rowAgent: {
    width: 110,
  },
  rowTime: {
    width: 90,
    textAlign: "right",
    color: theme.colors.foregroundMuted,
  },
  action: {
    width: 84,
    alignItems: "flex-end",
  },
  rowTimeCompact: {
    width: 58,
  },
  empty: {
    padding: 18,
    fontSize: 13 * theme.textScale,
    color: theme.colors.foregroundMuted,
  },
}));
