import { memo, useCallback, useMemo, useRef, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { StyleSheet } from "react-native-unistyles";
import type { AgentPermissionRequest } from "@ganger/protocol/agent-types";
import type { JobPermissions } from "@ganger/protocol/jobs";
import { MarkdownRenderer } from "@/components/markdown/renderer";
import { PressHighlight } from "@/components/ui/press-highlight";
import type { EditingTextInputHandle } from "@/components/ui/text-input";
import { useToast } from "@/contexts/toast-api-context";
import { useImageAttachmentPicker } from "@/hooks/use-image-attachment-picker";
import type { PickedImageAttachmentInput } from "@/hooks/image-attachment-picker";
import { useHostRuntimeClient } from "@/runtime/host-runtime";
import { ShellTextInput } from "@/shell/shell-text-input";
import { CODE_SURFACE_DATASET } from "@/styles/code-surface";
import { useSessionStore, type Agent } from "@/stores/session-store";
import type { StreamItem } from "@/types/stream";
import { WorkingRing } from "@/board/board-card";
import { JobIcon, type JobIconName } from "@/board/job-icons";
import { JobPermissionCard } from "@/board/job-permission-card";
import { buildJobChatRows, type JobChatRow, type ToolGroup } from "@/board/job-timeline";

const EMPTY_ITEMS: StreamItem[] = [];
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

const GROUP_ICONS: Record<ToolGroup["kind"], JobIconName> = {
  read: "eye",
  edit: "pencil",
  tests: "check",
  server: "globe",
  command: "terminal",
  web: "globe",
  other: "tool",
};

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
        {group.running ? (
          <WorkingRing />
        ) : (
          <JobIcon
            name={GROUP_ICONS[group.kind]}
            size={14}
            tone={group.kind === "tests" && !group.failedRun ? "success" : "secondary"}
          />
        )}
        <Text numberOfLines={1} style={styles.toolLabel}>
          {describeGroup(group, t)}
        </Text>
        {group.kind === "edit" ? (
          <Text style={styles.toolCount}>
            <Text style={styles.added}>{`+${group.added}`}</Text>{" "}
            <Text style={styles.removed}>{`-${group.removed}`}</Text>
          </Text>
        ) : null}
        {testResult ? (
          <Text style={[styles.toolCount, group.failed ? styles.removed : null]}>{testResult}</Text>
        ) : null}
        <JobIcon name="chevron" size={13} tone="muted" />
      </PressHighlight>
      {open ? (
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
      ) : null}
    </View>
  );
});

function ProviderBadge({ label }: { label: string }) {
  return (
    <View style={styles.badgeRow}>
      <View style={styles.badge}>
        <Text style={styles.badgeLetter}>{label.slice(0, 1).toUpperCase()}</Text>
      </View>
      <Text style={styles.badgeLabel}>{label}</Text>
    </View>
  );
}

function ChatRow({
  row,
  previous,
  providerLabel,
}: {
  row: JobChatRow;
  previous: JobChatRow | undefined;
  providerLabel: string;
}) {
  if (row.type === "user") {
    return (
      <View style={styles.userBubble}>
        <Text style={styles.userText}>{row.text}</Text>
      </View>
    );
  }
  if (row.type === "assistant") {
    return (
      <View style={styles.assistant}>
        {previous?.type === "assistant" ? null : <ProviderBadge label={providerLabel} />}
        <MarkdownRenderer text={row.text} compact />
      </View>
    );
  }
  return <ToolGroupRow group={row.group} />;
}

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

function readFileAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(String(reader.result)));
    reader.addEventListener("error", () => reject(reader.error ?? new Error("read failed")));
    reader.readAsDataURL(blob);
  });
}

async function toImagePayload(
  picked: PickedImageAttachmentInput,
): Promise<{ data: string; mimeType: string } | null> {
  let dataUrl: string | null = null;
  if (picked.source.kind === "data_url") dataUrl = picked.source.dataUrl;
  else if (picked.source.kind === "blob") dataUrl = await readFileAsDataUrl(picked.source.blob);
  if (!dataUrl) return null;
  const comma = dataUrl.indexOf(",");
  return { data: dataUrl.slice(comma + 1), mimeType: picked.mimeType };
}

function JobComposer({ agent, providerLabel }: { agent: Agent; providerLabel: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const client = useHostRuntimeClient(agent.serverId);
  const input = useRef<EditingTextInputHandle>(null);
  const [text, setText] = useState("");
  const [images, setImages] = useState<{ id: string; picked: PickedImageAttachmentInput }[]>([]);
  const [sending, setSending] = useState(false);
  const { pickImages } = useImageAttachmentPicker();
  const usage = agent.lastUsage;
  const contextPercent =
    usage?.contextWindowUsedTokens && usage.contextWindowMaxTokens
      ? Math.min(
          100,
          Math.round((usage.contextWindowUsedTokens / usage.contextWindowMaxTokens) * 100),
        )
      : null;
  const attach = useCallback(() => {
    void pickImages().then((picked) => {
      if (!picked?.length) return null;
      const added = picked.map((image) => ({
        id: `${Date.now()}-${Math.random()}`,
        picked: image,
      }));
      setImages((current) => [...current, ...added]);
      return null;
    });
  }, [pickImages]);
  const send = useCallback(async () => {
    const message = text.trim();
    if (!client || (!message && images.length === 0) || sending) return;
    setSending(true);
    try {
      const payloads = (
        await Promise.all(images.map((image) => toImagePayload(image.picked)))
      ).filter((image): image is { data: string; mimeType: string } => image !== null);
      await client.sendAgentMessage(
        agent.id,
        message,
        payloads.length > 0 ? { images: payloads } : {},
      );
      input.current?.reset();
      setText("");
      setImages([]);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("job.chat.sendFailed"));
    } finally {
      setSending(false);
    }
  }, [agent.id, client, images, sending, t, text, toast]);
  const submit = useCallback(() => void send(), [send]);
  const canSend = Boolean(text.trim() || images.length > 0) && !sending;
  return (
    <View style={styles.composerWrap}>
      <View style={styles.composer}>
        <ShellTextInput
          ref={input}
          initialValue=""
          multiline
          onChangeText={setText}
          onSubmitEditing={submit}
          placeholder={t("job.chat.placeholder", { agent: providerLabel })}
          accessibilityLabel={t("job.chat.placeholder", { agent: providerLabel })}
          style={styles.composerInput}
          testID="job-composer-input"
        />
        {images.length > 0 ? (
          <View style={styles.attachments}>
            {images.map((image) => (
              <Text key={image.id} style={styles.attachment}>
                {image.picked.fileName ?? "image"}
              </Text>
            ))}
          </View>
        ) : null}
        <View style={styles.composerBar}>
          <PressHighlight
            accessibilityRole="button"
            accessibilityLabel={t("job.chat.attach")}
            onPress={attach}
            style={styles.composerIcon}
          >
            <JobIcon name="paperclip" size={16} />
          </PressHighlight>
          {contextPercent !== null ? (
            <Text style={styles.context}>{t("job.chat.context", { percent: contextPercent })}</Text>
          ) : null}
          <View style={styles.spacer} />
          <PressHighlight
            accessibilityRole="button"
            accessibilityLabel={t("job.chat.send")}
            onPress={submit}
            disabled={!canSend}
            style={[styles.send, !canSend && styles.sendDisabled]}
            testID="job-composer-send"
          >
            <JobIcon name="arrowRight" size={16} tone="onAccent" strokeWidth={2.2} />
          </PressHighlight>
        </View>
      </View>
    </View>
  );
}

/**
 * The job's conversation, read the way the board does: what was asked, what the agent said,
 * its tool calls folded into lines, anything waiting for an answer, and a box to steer it.
 */
export function JobChat({
  agent,
  providerLabel,
  activity,
  wide,
  permissions,
  onAlwaysAllow,
}: {
  agent: Agent;
  providerLabel: string;
  /** What the agent is doing now, when it is working. */
  activity: string | null;
  wide: boolean;
  permissions: JobPermissions | null;
  onAlwaysAllow: (request: AgentPermissionRequest) => Promise<void>;
}) {
  const items = useJobStreamItems(agent.serverId, agent.id);
  const rows = useMemo(() => buildJobChatRows(items), [items]);
  const blocks = useMemo(() => groupRows(rows), [rows]);
  const scroll = useRef<ScrollView>(null);
  const toEnd = useCallback(() => scroll.current?.scrollToEnd({ animated: false }), []);
  return (
    <View style={styles.root}>
      <ScrollView
        ref={scroll}
        style={styles.scroll}
        contentContainerStyle={[styles.content, wide && styles.contentWide]}
        onContentSizeChange={toEnd}
        testID="job-chat"
      >
        {blocks.map((block, index) => {
          if (Array.isArray(block)) {
            return (
              <View key={block[0]?.id ?? index} style={styles.toolBlock}>
                {block.map((row) => (
                  <ChatRow key={row.id} row={row} previous={undefined} providerLabel="" />
                ))}
              </View>
            );
          }
          const previous = blocks[index - 1];
          return (
            <ChatRow
              key={block.id}
              row={block}
              previous={Array.isArray(previous) ? undefined : previous}
              providerLabel={providerLabel}
            />
          );
        })}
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
        {activity && agent.pendingPermissions.length === 0 ? (
          <View style={styles.activity}>
            <WorkingRing />
            <Text numberOfLines={1} style={styles.activityText}>
              {activity}
            </Text>
          </View>
        ) : null}
      </ScrollView>
      <JobComposer agent={agent} providerLabel={providerLabel} />
    </View>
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
  userBubble: {
    alignSelf: "flex-end",
    maxWidth: 360,
    paddingVertical: 10,
    paddingHorizontal: 13,
    borderTopLeftRadius: 12,
    borderTopRightRadius: 12,
    borderBottomRightRadius: 4,
    borderBottomLeftRadius: 12,
    backgroundColor: theme.colors.surfaceCardHover,
  },
  userText: {
    fontSize: 13.5,
    lineHeight: 20,
    color: theme.colors.foreground,
  },
  assistant: {
    gap: 6,
  },
  badgeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  badge: {
    width: 18,
    height: 18,
    borderRadius: 5,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.colors.surfaceCardHover,
  },
  badgeLetter: {
    fontSize: 10.5,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  badgeLabel: {
    fontSize: 12,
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
    fontSize: 12.5,
    color: theme.colors.foregroundSecondary,
  },
  toolCount: {
    fontSize: 12.5,
    color: theme.colors.foregroundSecondary,
    fontVariant: ["tabular-nums"],
  },
  added: {
    color: theme.colors.diffAddition,
  },
  removed: {
    color: theme.colors.diffDeletion,
  },
  toolEntries: {
    paddingLeft: 33,
    paddingRight: 10,
    paddingBottom: 4,
    gap: 2,
  },
  toolEntry: {
    fontSize: 12,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foregroundMuted,
  },
  activity: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  activityText: {
    flexShrink: 1,
    fontSize: 12.5,
    color: theme.colors.foregroundSecondary,
  },
  composerWrap: {
    paddingHorizontal: 16,
    paddingBottom: 16,
  },
  composer: {
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surfaceCard,
  },
  composerInput: {
    minHeight: 40,
    maxHeight: 160,
    fontSize: 13.5,
    lineHeight: 20,
    color: theme.colors.foreground,
    fontFamily: theme.fontFamily.ui,
  },
  attachments: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  attachment: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    fontSize: 12,
    color: theme.colors.foregroundSecondary,
    backgroundColor: theme.colors.surfaceCardHover,
  },
  composerBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  composerIcon: {
    width: 30,
    height: 30,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  context: {
    marginLeft: 4,
    fontSize: 12,
    color: theme.colors.foregroundMuted,
  },
  spacer: {
    flex: 1,
  },
  send: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.colors.accent,
  },
  sendDisabled: {
    opacity: 0.5,
  },
}));
