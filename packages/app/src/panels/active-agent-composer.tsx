import { useLook } from "@/appearance/look-context";
import { router } from "expo-router";
import { type ReactNode, useCallback, useMemo, useState } from "react";
import { StyleSheet as RNStyleSheet, View, type LayoutChangeEvent } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import type { WorkspaceComposerAttachment } from "@/attachments/types";
import { useWorkspaceAttachmentScopeKey } from "@/attachments/workspace-attachments-store";
import {
  buildDraftAgentSetup,
  type ClientSlashCommand,
  type ClientSlashCommandKind,
} from "@/client-slash-commands";
import { FileDropZone } from "@/components/file-drop/file-drop-zone";
import { OverlayDismissalScope } from "@/components/ui/overlay-dismissal";
import { Composer } from "@/composer";
import { ComposerDock } from "@/composer/dock";
import type { AgentInputDraft } from "@/composer/draft/input-draft";
import type { ComposerEditingSession } from "@/composer/editing-session";
import { COMPACT_CONTENT_WIDTH, useIsCompactFormFactor } from "@/constants/layout";
import { isNative } from "@/constants/platform";
import { useArchiveAgent } from "@/hooks/use-archive-agent";
import { useContainerWidthBelow } from "@/hooks/use-container-width";
import { useSettings } from "@/hooks/use-settings";
import { useKeyboardActionDispatcher } from "@/keyboard/keyboard-action-dispatcher-context";
import { OpenInTerminalBar, useChatTerminalId } from "./open-in-terminal";
import { RewindSheet } from "./rewind-sheet";
import { StatusLine } from "./status-line";
import { TerminalStatus } from "./terminal-status";
import { ChatScreenSheet, type ChatScreen } from "@/panels/chat-screens";
import { usePaneContext } from "@/panels/pane-context";
import { resolveChatAgentFromSession } from "@/panels/resolve-chat-agent";
import { useHostRuntimeClient } from "@/runtime/host-runtime";
import { buildGangerSettingsRoute } from "@/shell/settings-sections";
import { generateDraftId } from "@/stores/draft-keys";
import { useSessionStore } from "@/stores/session-store";
import { useWorkspaceLayoutStore } from "@/stores/workspace-layout-store";
import { buildWorkspaceTabPersistenceKey } from "@/workspace-tabs/model";
import { openWorkspaceChanges } from "@/workspace-tabs/open-supporting-view";

const CHAT_SCREENS: Partial<Record<ClientSlashCommandKind, ChatScreen>> = {
  "open-context": "context",
  "open-subagents": "subagents",
  "open-output-styles": "output-styles",
};

/** Narrower than this, the Terminal look's status line keeps to the chat's own controls. */
const STATUS_WIDTH = 940;

/** The composer of an agent that exists, wherever its chat is shown. */
export function ActiveAgentComposer({
  agentId,
  serverId,
  isPaneFocused,
  cwd,
  isSubmitLoading,
  agentInputDraft,
  editingSession,
  placeholder,
  fitsControlsToWidth = false,
  onAttentionInputFocus,
  onAttentionPromptSend,
  onComposerHeightChange,
  onMessageSent,
}: {
  agentId: string;
  serverId: string;
  isPaneFocused: boolean;
  cwd: string;
  isSubmitLoading: boolean;
  agentInputDraft: AgentInputDraft;
  editingSession: ComposerEditingSession;
  placeholder?: string;
  /** A narrow column on a desktop window drops labels as it must, but never folds as a phone does. */
  fitsControlsToWidth?: boolean;
  onAttentionInputFocus: () => void;
  onAttentionPromptSend: () => void;
  onComposerHeightChange: (height: number) => void;
  onMessageSent: () => void;
}) {
  const isCompactFormFactor = useIsCompactFormFactor();
  const { onLayout: onInputAreaLayout, isBelow: isCompactComposerLayout } = useContainerWidthBelow(
    COMPACT_CONTENT_WIDTH,
    { initialIsBelow: isCompactFormFactor },
  );
  const { onLayout: onStatusLayout, isBelow: isStatusNarrow } = useContainerWidthBelow(
    STATUS_WIDTH,
    { initialIsBelow: true },
  );
  const onLayout = useCallback(
    (event: LayoutChangeEvent) => {
      onInputAreaLayout(event);
      onStatusLayout(event);
    },
    [onInputAreaLayout, onStatusLayout],
  );
  const showsStatus = useLook() === "terminal" && !isStatusNarrow;
  const statusContent = useMemo(
    () => (showsStatus ? <TerminalStatus serverId={serverId} agentId={agentId} /> : null),
    [agentId, serverId, showsStatus],
  );
  const paneContext = usePaneContext();
  const openInSidePane = useSettings((settings) => settings.openInSidePane);
  const { workspaceId, tabId, retargetCurrentTab } = paneContext;
  const { archiveAgent } = useArchiveAgent();
  const client = useHostRuntimeClient(serverId);
  const keyboardActions = useKeyboardActionDispatcher();
  const [openScreen, setOpenScreen] = useState<ChatScreen | null>(null);
  const [isRewindOpen, setIsRewindOpen] = useState(false);
  const canRewind = useSessionStore(
    (state) =>
      state.sessions[serverId]?.agents?.get(agentId)?.capabilities?.supportsRewindConversation ===
      true,
  );
  const openRewind = useCallback(() => setIsRewindOpen(true), []);
  const closeRewind = useCallback(() => setIsRewindOpen(false), []);
  const closeScreen = useCallback(() => setOpenScreen(null), []);
  const closeWorkspaceTab = useWorkspaceLayoutStore((state) => state.closeTab);
  const hideWorkspaceAgent = useWorkspaceLayoutStore((state) => state.hideAgent);
  const unpinWorkspaceAgent = useWorkspaceLayoutStore((state) => state.unpinAgent);
  const workspaceAttachmentScopeKey = useWorkspaceAttachmentScopeKey({
    serverId,
    cwd,
    workspaceId,
  });
  const attachmentScopeKeys = useMemo(
    () => [workspaceAttachmentScopeKey],
    [workspaceAttachmentScopeKey],
  );
  const handleOpenWorkspaceAttachment = useCallback(
    (attachment: WorkspaceComposerAttachment) => {
      if (attachment.kind !== "review") {
        return;
      }
      openWorkspaceChanges({
        isCompact: isCompactFormFactor,
        workspaceKey: buildWorkspaceTabPersistenceKey({ serverId, workspaceId }),
        preferences: openInSidePane,
      });
    },
    [isCompactFormFactor, openInSidePane, serverId, workspaceId],
  );

  const handleClientSlashCommand = useCallback(
    async (command: ClientSlashCommand) => {
      const agent = resolveChatAgentFromSession(useSessionStore.getState(), serverId, agentId);
      if (!agent) {
        throw new Error("Agent not found");
      }

      if (command.kind === "open-rewind") {
        setIsRewindOpen(true);
        return;
      }
      const chatScreen = CHAT_SCREENS[command.kind];
      if (chatScreen) {
        setOpenScreen(chatScreen);
        return;
      }
      if (command.kind === "choose-model") {
        keyboardActions.dispatch({ id: "message-input.model.open", scope: "message-input" });
        return;
      }
      if (command.kind === "open-mcp-servers") {
        router.push(buildGangerSettingsRoute("mcp-servers"));
        return;
      }
      if (command.kind === "clear-chat") {
        await client?.clearAgentConversation(agentId);
        return;
      }

      const workspaceKey = buildWorkspaceTabPersistenceKey({ serverId, workspaceId });
      if (workspaceKey) {
        unpinWorkspaceAgent(workspaceKey, agentId);
        hideWorkspaceAgent(workspaceKey, agentId);
      }

      if (command.kind === "replace-agent-with-draft") {
        retargetCurrentTab({
          kind: "draft",
          draftId: generateDraftId(),
          setup: buildDraftAgentSetup(agent),
        });
      } else if (workspaceKey) {
        closeWorkspaceTab(workspaceKey, tabId);
      }

      await archiveAgent({ serverId, agentId });
    },
    [
      agentId,
      archiveAgent,
      client,
      closeWorkspaceTab,
      hideWorkspaceAgent,
      keyboardActions,
      retargetCurrentTab,
      serverId,
      tabId,
      unpinWorkspaceAgent,
      workspaceId,
    ],
  );

  const isInTerminal = useChatTerminalId(serverId, agentId) !== null;
  if (isInTerminal) return <OpenInTerminalBar serverId={serverId} agentId={agentId} />;

  return (
    <View style={staticStyles.inputAreaWrapper} onLayout={onLayout}>
      <Composer
        agentId={agentId}
        serverId={serverId}
        workspaceId={workspaceId}
        blurOnSubmit={isNative}
        isPaneFocused={isPaneFocused}
        textSource={agentInputDraft.textSource}
        onChangeText={agentInputDraft.editText}
        textReplacement={agentInputDraft.textReplacement}
        attachments={agentInputDraft.attachments}
        attachmentScopeKeys={attachmentScopeKeys}
        onOpenWorkspaceAttachment={handleOpenWorkspaceAttachment}
        onChangeAttachments={agentInputDraft.setAttachments}
        statusContent={statusContent}
        cwd={cwd}
        clearDraft={agentInputDraft.clear}
        editingSession={editingSession}
        placeholder={placeholder}
        autoFocus
        autoFocusKey={String(agentInputDraft.attachmentFocusRequestId)}
        isSubmitLoading={isSubmitLoading}
        onAttentionInputFocus={onAttentionInputFocus}
        onAttentionPromptSend={onAttentionPromptSend}
        onComposerHeightChange={onComposerHeightChange}
        onMessageSent={onMessageSent}
        onClientSlashCommand={handleClientSlashCommand}
        onEscapeTwice={canRewind ? openRewind : undefined}
        isCompactLayout={fitsControlsToWidth ? isCompactFormFactor : isCompactComposerLayout}
      />
      <StatusLine serverId={serverId} agentId={agentId} />
      <RewindSheet
        serverId={serverId}
        agentId={agentId}
        visible={isRewindOpen}
        onClose={closeRewind}
      />
      <ChatScreenSheet
        serverId={serverId}
        agentId={agentId}
        screen={openScreen}
        onClose={closeScreen}
      />
    </View>
  );
}

/** A chat's transcript, its composer and what covers both, with files dropped anywhere on it. */
export function ChatSurface({
  children,
  disabled,
  fullscreen,
}: {
  children: [ReactNode, ReactNode, ReactNode];
  disabled: boolean;
  fullscreen: boolean;
}) {
  // The tracks above the composer open their pages from outside it, so focusing the composer
  // closes everything the chat opened.
  return (
    <OverlayDismissalScope>
      <FileDropZone style={styles.container} disabled={disabled}>
        <ComposerDock fullscreen={fullscreen}>{children}</ComposerDock>
      </FileDropZone>
    </OverlayDismissalScope>
  );
}

const staticStyles = RNStyleSheet.create({
  inputAreaWrapper: {
    width: "100%",
    flexShrink: 1,
    // Content-sized inline; fills the dock's fullscreen slot.
    flexGrow: 1,
  },
});

const styles = StyleSheet.create((theme) => ({
  container: {
    flex: 1,
    backgroundColor: theme.colors.surface0,
  },
}));
