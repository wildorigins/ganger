import {
  memo,
  useCallback,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { ScrollView, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { StyleSheet } from "react-native-unistyles";
import type { AgentPermissionRequest } from "@ganger/protocol/agent-types";
import type { JobPermissions } from "@ganger/protocol/jobs";
import { AgentCommandsProvider } from "@/agent-commands";
import { CHAT_COLUMN_WIDTH } from "@/appearance/look";
import { useLook } from "@/appearance/look-context";
import { RewindComposerRestoreProvider } from "@/components/rewind/composer-restore";
import { useAgentInputDraft } from "@/composer/draft/input-draft";
import { useComposerEditingSession, useComposerFullscreen } from "@/composer/editing-session";
import { resolveComposerTrackTailClearance } from "@/composer/pill-styles";
import { useIsCompactFormFactor } from "@/constants/layout";
import { useArchiveAgent } from "@/hooks/use-archive-agent";
import { ActiveAgentComposer, ChatSurface } from "@/panels/active-agent-composer";
import { AgentTracks } from "@/panels/agent-tracks";
import { usePaneFocus } from "@/panels/pane-context";
import { buildDraftStoreKey } from "@/stores/draft-keys";
import { useParentAgentId } from "@/subagents/parent";
import { CompactionMarker, Notification, UserMessage } from "@/components/message";
import {
  UserMessageExpansionContext,
  useAgentUserMessageExpansion,
} from "@/components/user-message/expansion-context";
import { useHostRuntimeClient, useHostRuntimeIsConnected } from "@/runtime/host-runtime";
import { ProviderLogo } from "@/components/provider-logo";
import { MarkdownRenderer } from "@/components/markdown/renderer";
import { Button } from "@/components/ui/button";
import { PressHighlight } from "@/components/ui/press-highlight";
import { CODE_SURFACE_DATASET } from "@/styles/code-surface";
import { useSessionStore, type Agent } from "@/stores/session-store";
import type { StreamItem } from "@/types/stream";
import { JobIcon, type JobIconName } from "@/board/job-icons";
import { TerminalLine, TodoRows, ToolRow } from "@/board/look-rows";
import { useKeptScroll } from "@/board/kept-scroll";
import { useRevealedText } from "@/hooks/use-revealed-text";
import { Fold, Turn } from "@/motion/fold";
import { Roll } from "@/motion/roll";
import { LiveLine } from "@/board/live-line";
import { useRisingRows } from "@/board/rising-rows";
import { StatusLine } from "@/board/status-line";
import type { EndMark } from "@/motion/wheel-shape";
import { WorkMark } from "@/motion/work-mark";
import { rowDataSet } from "@/board/visible-rows";
import { JobPermissionCard } from "@/board/job-permission-card";
import {
  buildJobChatRows,
  keepSameRows,
  type JobChatRow,
  type ToolGroup,
} from "@/board/job-timeline";

const EMPTY_ITEMS: StreamItem[] = [];
const CHAT_GUTTER = 16;
const EXPANDED = { expanded: true } as const;
const COLLAPSED = { expanded: false } as const;

export function useJobStreamItems(serverId: string, agentId: string): StreamItem[] {
  const tail = useSessionStore(
    (state) => state.sessions[serverId]?.agentStreamTail.get(agentId) ?? EMPTY_ITEMS,
  );
  const head = useSessionStore(
    (state) => state.sessions[serverId]?.agentStreamHead.get(agentId) ?? EMPTY_ITEMS,
  );
  return useMemo(() => (head.length > 0 ? [...tail, ...head] : tail), [head, tail]);
}

function noop() {}

const GROUP_ICONS: Record<ToolGroup["kind"], JobIconName> = {
  read: "eye",
  edit: "pencil",
  tests: "check",
  server: "globe",
  command: "terminal",
  web: "globe",
  other: "tool",
};

/** What a finished group's mark says. One that was cut off came to nothing either way. */
function groupEnd(group: ToolGroup): EndMark | null {
  if (group.running || group.stopped) return null;
  return group.failedRun ? "cross" : "tick";
}

function describeGroup(group: ToolGroup, t: TFunction): string {
  const count = group.entries.length;
  switch (group.kind) {
    case "read":
      return t(count === 1 ? "job.chat.readOne" : "job.chat.readMany", { count });
    case "edit":
      return t(count === 1 ? "job.chat.editedOne" : "job.chat.editedMany", { count });
    case "tests":
      return t(group.running ? "job.chat.testsRunning" : "job.chat.tests");
    case "server":
      return group.port ? t("job.chat.serverPort", { port: group.port }) : t("job.chat.server");
    case "command":
      return t(count === 1 ? "job.chat.commandOne" : "job.chat.commandMany", { count });
    case "web":
      return t(count === 1 ? "job.chat.webOne" : "job.chat.webMany", { count });
    default:
      return t(count === 1 ? "job.chat.otherOne" : "job.chat.otherMany", { count });
  }
}

function describeTestResult(group: ToolGroup, t: TFunction): string | null {
  if (group.kind !== "tests" || group.running) return null;
  if (group.failed) return t("job.chat.failed", { count: group.failed });
  if (group.passed !== null) return t("job.chat.passed", { count: group.passed });
  return null;
}

/** Words with a count in them, where only the count moves. */
function RollingCount({ text, count }: { text: string; count: number }) {
  const [before, after] = text.split(String(count), 2);
  if (after === undefined) return text;
  return (
    <>
      {before}
      <Roll text={String(count)} />
      {after}
    </>
  );
}

const ToolGroupRow = memo(function ToolGroupRow({ group }: { group: ToolGroup }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [hovered, setHovered] = useState(false);
  const toggle = useCallback(() => setOpen((value) => !value), []);
  const hoverIn = useCallback(() => setHovered(true), []);
  const hoverOut = useCallback(() => setHovered(false), []);
  const testResult = describeTestResult(group, t);
  return (
    <View>
      <PressHighlight
        accessibilityRole="button"
        accessibilityState={open ? EXPANDED : COLLAPSED}
        onPress={toggle}
        onHoverIn={hoverIn}
        onHoverOut={hoverOut}
        style={[styles.toolRow, hovered && styles.toolRowHovered]}
      >
        <WorkMark working={group.running} end={groupEnd(group)} size={16}>
          <JobIcon name={GROUP_ICONS[group.kind]} size={14} tone="secondary" />
        </WorkMark>
        <Text numberOfLines={1} style={styles.toolLabel}>
          <RollingCount text={describeGroup(group, t)} count={group.entries.length} />
        </Text>
        {group.kind === "edit" ? (
          <Text style={styles.toolCount}>
            <Text style={styles.added}>
              <Roll text={`+${group.added}`} />
            </Text>{" "}
            <Text style={styles.removed}>
              <Roll text={`-${group.removed}`} />
            </Text>
          </Text>
        ) : null}
        {testResult ? (
          <Text style={[styles.toolCount, group.failed ? styles.removed : null]}>{testResult}</Text>
        ) : null}
        <Turn open={open}>
          <JobIcon name="chevron" size={13} tone="muted" />
        </Turn>
      </PressHighlight>
      <LiveLine text={open ? null : group.newest} />
      <Fold open={open}>
        <View style={styles.toolEntries}>
          {group.entries.map((entry) => (
            <Text
              key={entry}
              numberOfLines={1}
              style={styles.toolEntry}
              dataSet={CODE_SURFACE_DATASET}
            >
              {entry}
            </Text>
          ))}
        </View>
      </Fold>
    </View>
  );
});

const OUTPUT_LINES = 12;

/** What the user's own command printed. The end matters most, so that is what shows first. */
function CommandOutput({ text, exitCode }: { text: string; exitCode: number | null }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const toggle = useCallback(() => setOpen((value) => !value), []);
  const lines = useMemo(() => text.split("\n"), [text]);
  const hidden = lines.length - OUTPUT_LINES;
  return (
    <View style={styles.output} testID="job-command-output">
      {hidden > 0 ? (
        <Button variant="ghost" size="sm" onPress={toggle} style={styles.outputToggle}>
          {open ? t("job.chat.outputLess") : t("job.chat.outputMore", { count: hidden })}
        </Button>
      ) : null}
      {text ? (
        <Text selectable style={styles.outputText} dataSet={CODE_SURFACE_DATASET}>
          {open || hidden <= 0 ? text : lines.slice(-OUTPUT_LINES).join("\n")}
        </Text>
      ) : null}
      {exitCode ? (
        <Text style={[styles.toolCount, styles.removed]}>
          {t("job.chat.outputExit", { code: exitCode })}
        </Text>
      ) : null}
    </View>
  );
}

function ProviderBadge({ agent, label }: { agent: Agent; label: string }) {
  return (
    <View style={styles.badgeRow}>
      <ProviderLogo provider={agent.provider} serverId={agent.serverId} />
      <Text style={styles.badgeLabel}>{label}</Text>
    </View>
  );
}

/** What the agent said. Only the Wild look names the agent above it. */
function AssistantRow({
  agent,
  text,
  streaming,
  label,
}: {
  agent: Agent;
  text: string;
  /** Whether more of it may still come. */
  streaming: boolean;
  /** The agent's name, on the first of its messages in a row. */
  label: string | null;
}) {
  const look = useLook();
  const revealed = useRevealedText(text, streaming ? "streaming" : "complete");
  const moving = streaming || revealed.length < text.length;
  if (look === "terminal") {
    return (
      <TerminalLine tone="agent">
        <MarkdownRenderer text={revealed} compact streaming={moving} />
      </TerminalLine>
    );
  }
  return (
    <View style={styles.assistant}>
      {label && look === "wild" ? <ProviderBadge agent={agent} label={label} /> : null}
      <MarkdownRenderer text={revealed} compact streaming={moving} />
    </View>
  );
}

const ChatRow = memo(function ChatRow({
  agent,
  row,
  label,
  streaming,
}: {
  agent: Agent;
  row: JobChatRow;
  /** The agent's name, on the first of its messages in a row. */
  label: string | null;
  streaming: boolean;
}) {
  const { t } = useTranslation();
  const client = useHostRuntimeClient(agent.serverId);
  if (row.type === "user") {
    const { message } = row;
    return (
      <UserMessage
        itemId={message.id}
        serverId={agent.serverId}
        agentId={agent.id}
        messageId={message.messageId}
        message={message.text}
        sender={message.sender}
        images={message.images}
        attachments={message.attachments}
        timestamp={message.timestamp.getTime()}
        capabilities={agent.capabilities}
        client={client}
        disableOuterSpacing
      />
    );
  }
  if (row.type === "compaction") {
    const { status, trigger, preTokens } = row.item;
    return <CompactionMarker status={status} trigger={trigger} preTokens={preTokens} />;
  }
  if (row.type === "notice") {
    return <Notification level={row.item.level} message={row.item.message} />;
  }
  if (row.type === "blocked") {
    return (
      <Notification
        level="warning"
        message={t("job.chat.hookBlocked", { entry: row.entry, reason: row.reason })}
      />
    );
  }
  if (row.type === "output") return <CommandOutput text={row.text} exitCode={row.exitCode} />;
  if (row.type === "assistant") {
    return <AssistantRow agent={agent} text={row.text} streaming={streaming} label={label} />;
  }
  if (row.type === "tool") return <ToolRow tool={row.tool} />;
  if (row.type === "todos") return <TodoRows items={row.items} />;
  return <ToolGroupRow group={row.group} />;
});

/** Rows of tool groups sit together with a smaller gap than the messages around them. */
function groupRows(rows: JobChatRow[]): (JobChatRow | JobChatRow[])[] {
  const blocks: (JobChatRow | JobChatRow[])[] = [];
  for (const row of rows) {
    const last = blocks.at(-1);
    if (row.type === "tools" && Array.isArray(last)) last.push(row);
    else blocks.push(row.type === "tools" ? [row] : row);
  }
  return blocks;
}

/** The chat's rows. One that says the same as before is the same object, and is not drawn again. */
function useChatRows(items: StreamItem[], isWorking: boolean, toolLines: boolean): JobChatRow[] {
  const [kept, setKept] = useState<JobChatRow[]>([]);
  const rows = useMemo(
    () => keepSameRows(kept, buildJobChatRows(items, { isWorking, toolLines })),
    // The rows drawn last are only looked up, and must not cause another pass.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, isWorking, toolLines],
  );
  if (rows !== kept) setKept(rows);
  return rows;
}

function rowLabel(row: JobChatRow, previous: JobChatRow | undefined, agent: string): string | null {
  return row.type === "assistant" && previous?.type !== "assistant" ? agent : null;
}

/** What was asked, said and done, oldest first, and what the agent is doing now. */
function JobTranscript({
  agent,
  providerLabel,
  scroll,
  children,
}: {
  agent: Agent;
  providerLabel: string;
  scroll: RefObject<ScrollView | null>;
  /** What waits for an answer, between the chat and the status line. */
  children: ReactNode;
}) {
  const items = useJobStreamItems(agent.serverId, agent.id);
  const connected = useHostRuntimeIsConnected(agent.serverId);
  const isWorking =
    connected && (agent.status === "running" || (agent.backgroundWork?.count ?? 0) > 0);
  const rows = useChatRows(items, isWorking, useLook() !== "wild");
  const blocks = useMemo(() => groupRows(rows), [rows]);
  const arriving = useMemo(
    () => rows.map(({ id, type }) => ({ id, sent: type === "user" })),
    [rows],
  );
  useRisingRows(scroll, arriving);
  const expansion = useAgentUserMessageExpansion(agent.id);
  const lastId = rows.at(-1)?.id;
  return (
    <UserMessageExpansionContext.Provider value={expansion}>
      {blocks.map((block, index) => {
        if (Array.isArray(block)) {
          return (
            <View key={block[0]?.id ?? index} style={styles.toolBlock}>
              {block.map((row) => (
                <View key={row.id} dataSet={rowDataSet(row.id)}>
                  <ChatRow agent={agent} row={row} label={null} streaming={false} />
                </View>
              ))}
            </View>
          );
        }
        const previous = blocks[index - 1];
        return (
          <View key={block.id} dataSet={rowDataSet(block.id)}>
            <ChatRow
              agent={agent}
              row={block}
              label={rowLabel(block, Array.isArray(previous) ? undefined : previous, providerLabel)}
              streaming={isWorking && block.id === lastId}
            />
          </View>
        );
      })}
      {children}
      <StatusLine agent={agent} items={items} />
    </UserMessageExpansionContext.Provider>
  );
}

function useChatPlaceholder(agent: string): string {
  const { t } = useTranslation();
  const look = useLook();
  const isCompact = useIsCompactFormFactor();
  if (look === "terminal" && !isCompact) return "";
  return look === "chat" ? t("job.chat.replyPlaceholder") : t("job.chat.placeholder", { agent });
}

/**
 * The job's conversation, read the way the board does: what was asked, what the agent said,
 * its tool calls folded into lines, anything waiting for an answer, and a box to steer it.
 */
export function JobChat({
  agent,
  workspaceId,
  providerLabel,
  wide,
  permissions,
  onAlwaysAllow,
}: {
  agent: Agent;
  workspaceId: string;
  providerLabel: string;
  wide: boolean;
  permissions: JobPermissions | null;
  onAlwaysAllow: (request: AgentPermissionRequest) => Promise<void>;
}) {
  const { serverId, id: agentId } = agent;
  const look = useLook();
  const placeholder = useChatPlaceholder(providerLabel);
  const isCompact = useIsCompactFormFactor();
  const scroll = useRef<ScrollView>(null);
  const { toEnd, jumpToEnd, scrollProps } = useKeptScroll(`${serverId}:${agentId}`, scroll);
  const { isPaneFocused } = usePaneFocus();
  const { isArchivingAgent } = useArchiveAgent();
  const archiving = isArchivingAgent({ serverId, agentId });
  const editingSession = useComposerEditingSession("chat");
  const fullscreen = useComposerFullscreen(editingSession);
  const parentAgentId = useParentAgentId(serverId, agentId);
  const draft = useAgentInputDraft({ draftKey: buildDraftStoreKey({ serverId, agentId }) });
  const canType = !agent.archivedAt && !archiving;
  const contentStyle = useMemo(
    () => [
      styles.content,
      wide && styles.contentWide,
      look === "terminal" && styles.contentTerminal,
      look === "chat" && styles.contentChat,
      canType && { paddingBottom: resolveComposerTrackTailClearance(isCompact) },
    ],
    [canType, isCompact, look, wide],
  );
  return (
    <RewindComposerRestoreProvider
      textSource={draft.textSource}
      setText={draft.replaceText}
      onRewindComplete={jumpToEnd}
    >
      <AgentCommandsProvider
        serverId={serverId}
        agentId={agentId}
        editingSession={editingSession}
        enabled={canType}
      >
        <ChatSurface disabled={!canType} fullscreen={fullscreen}>
          <View style={styles.root}>
            <ScrollView
              ref={scroll}
              style={styles.scroll}
              contentContainerStyle={contentStyle}
              {...scrollProps}
              testID="job-chat"
            >
              <JobTranscript agent={agent} providerLabel={providerLabel} scroll={scroll}>
                {agent.pendingPermissions.map((request) => (
                  <JobPermissionCard
                    key={request.id}
                    agent={agent}
                    request={request}
                    providerLabel={providerLabel}
                    permissions={permissions}
                    onAlwaysAllow={onAlwaysAllow}
                  />
                ))}
              </JobTranscript>
            </ScrollView>
            {canType ? (
              <AgentTracks
                serverId={serverId}
                workspaceId={workspaceId}
                agentId={agentId}
                parentAgentId={parentAgentId}
                opensInSheet
              />
            ) : null}
          </View>
          {canType ? (
            <ActiveAgentComposer
              agentId={agentId}
              serverId={serverId}
              isPaneFocused={isPaneFocused}
              cwd={agent.cwd}
              isSubmitLoading={false}
              agentInputDraft={draft}
              editingSession={editingSession}
              placeholder={placeholder}
              fitsControlsToWidth
              onAttentionInputFocus={noop}
              onAttentionPromptSend={noop}
              onComposerHeightChange={toEnd}
              onMessageSent={jumpToEnd}
            />
          ) : null}
          {null}
        </ChatSurface>
      </AgentCommandsProvider>
    </RewindComposerRestoreProvider>
  );
}

const styles = StyleSheet.create((theme) => ({
  root: {
    flex: 1,
    minHeight: 0,
  },
  scroll: {
    flex: 1,
  },
  content: {
    paddingVertical: 18,
    paddingHorizontal: 20,
    gap: 14,
  },
  contentWide: {
    paddingHorizontal: 24,
    gap: 16,
  },
  contentTerminal: {
    gap: 10,
    paddingVertical: 16,
    paddingHorizontal: 26,
  },
  // The column is 760 wide without the padding that keeps it off a narrow window's edges.
  contentChat: {
    gap: 12,
    width: "100%",
    maxWidth: CHAT_COLUMN_WIDTH + 2 * CHAT_GUTTER,
    marginHorizontal: "auto",
    paddingVertical: 14,
    paddingHorizontal: CHAT_GUTTER,
  },
  assistant: {
    gap: 6,
  },
  badgeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  badgeLabel: {
    fontSize: 12 * theme.textScale,
    color: theme.colors.foregroundSecondary,
  },
  toolBlock: {
    gap: 4,
  },
  toolRow: {
    height: 30,
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    paddingHorizontal: 10,
    borderRadius: 8,
  },
  toolRowHovered: {
    backgroundColor: theme.colors.surfaceCardHover,
  },
  toolLabel: {
    flex: 1,
    minWidth: 0,
    fontSize: 12.5 * theme.textScale,
    color: theme.colors.foregroundSecondary,
  },
  toolCount: {
    fontSize: 12.5 * theme.textScale,
    color: theme.colors.foregroundSecondary,
    fontVariant: ["tabular-nums"],
  },
  added: {
    color: theme.colors.diffAddition,
  },
  removed: {
    color: theme.colors.diffDeletion,
  },
  output: {
    alignItems: "flex-start",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: theme.borderRadius.lg,
    backgroundColor: theme.colors.surface1,
  },
  outputToggle: {
    marginLeft: -8,
  },
  outputText: {
    fontSize: 12 * theme.textScale,
    lineHeight: 18,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foreground,
  },
  toolEntries: {
    paddingLeft: 33,
    paddingRight: 10,
    paddingBottom: 4,
    gap: 2,
  },
  toolEntry: {
    fontSize: 12 * theme.textScale,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foregroundMuted,
  },
}));
