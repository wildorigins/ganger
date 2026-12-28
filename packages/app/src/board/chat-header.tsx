import { useCallback, useState } from "react";
import { Text, View, type LayoutChangeEvent } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import { CHAT_LABEL } from "@ganger/protocol/agent-labels";
import { JobIcon } from "@/board/job-icons";
import { leaveJob } from "@/board/job-header";
import { PillButton } from "@/board/pill-button";
import { CompactHeader } from "@/components/headers/compact-header";
import { agentNameFor } from "@/connections/agent-name";
import { useToast } from "@/contexts/toast-context";
import { useProvidersSnapshot } from "@/hooks/use-providers-snapshot";
import { useHostRuntimeClient } from "@/runtime/host-runtime";
import type { Agent } from "@/stores/session-store";
import { CODE_SURFACE_DATASET } from "@/styles/code-surface";
import { toErrorMessage } from "@/utils/error-messages";

/** Narrower than this, half of a split window, only the project fits beside the name. */
const WHOLE_PLACE_WIDTH = 720;

/** Puts a chat on the board. It keeps its folder, its history and its tab. */
function useMakeJob(agent: Agent) {
  const { t } = useTranslation();
  const toast = useToast();
  const client = useHostRuntimeClient(agent.serverId);
  const [busy, setBusy] = useState(false);
  const makeJob = useCallback(() => {
    if (!client) return;
    setBusy(true);
    void client
      .updateAgent(agent.id, { labels: { [CHAT_LABEL]: "0" } })
      .then(
        () => toast.show(t("chats.madeJob")),
        (error: unknown) => toast.error(toErrorMessage(error)),
      )
      .finally(() => setBusy(false));
  }, [agent.id, client, t, toast]);
  return { busy, makeJob };
}

/** The top of a chat on board 19.28: its name, where it is, and the two places it can go. */
export function ChatHeader({
  agent,
  projectName,
  compact,
  onOpenTerminal,
}: {
  agent: Agent;
  projectName: string | null;
  compact: boolean;
  onOpenTerminal: (() => void) | null;
}) {
  const { t } = useTranslation();
  const { entries } = useProvidersSnapshot(agent.serverId);
  const { busy, makeJob } = useMakeJob(agent);
  const title = agent.title?.trim() || t("tabs.untitled");
  const branch = agent.projectPlacement?.checkout.currentBranch ?? null;
  const provider = agentNameFor(agent.provider, entries);
  const [narrow, setNarrow] = useState(false);
  const measure = useCallback((event: LayoutChangeEvent) => {
    const { width } = event.nativeEvent.layout;
    if (width > 0) setNarrow(width < WHOLE_PLACE_WIDTH);
  }, []);
  const makeJobButton = agent.archivedAt ? null : (
    <PillButton
      label={t("chats.makeJob")}
      icon="job"
      onPress={makeJob}
      busy={busy}
      testID="chat-make-job"
    />
  );
  if (compact) {
    return (
      <>
        <CompactHeader navigation="back" onBack={leaveJob} title={title} />
        <View style={styles.compactMeta}>
          <Text numberOfLines={1} style={[styles.meta, styles.grow]}>
            {[projectName, branch, provider].filter(Boolean).join(" · ")}
          </Text>
          {makeJobButton}
        </View>
      </>
    );
  }
  return (
    <View style={styles.header} onLayout={measure} testID="chat-header">
      <Text numberOfLines={1} style={styles.title} accessibilityRole="header">
        {title}
      </Text>
      <View style={styles.place}>
        {projectName ? (
          <Text numberOfLines={1} style={styles.meta}>
            {narrow ? projectName : `${projectName} ·`}
          </Text>
        ) : null}
        {branch && !narrow ? <JobIcon name="branch" size={13} tone="muted" /> : null}
        {branch && !narrow ? (
          <Text numberOfLines={1} style={styles.branch} dataSet={CODE_SURFACE_DATASET}>
            {branch}
          </Text>
        ) : null}
        {narrow ? null : (
          <Text numberOfLines={1} style={styles.meta}>
            {branch ? `· ${provider}` : provider}
          </Text>
        )}
      </View>
      <View style={styles.actions}>
        {makeJobButton}
        {onOpenTerminal ? (
          <PillButton
            label={t("board.job.openTerminal")}
            icon="terminal"
            onPress={onOpenTerminal}
          />
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  header: {
    height: 56,
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 24,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  title: {
    flexShrink: 1,
    fontSize: 16,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  place: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  meta: {
    flexShrink: 1,
    fontSize: 12.5,
    color: theme.colors.foregroundMuted,
  },
  branch: {
    flexShrink: 1,
    fontSize: 12,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foregroundMuted,
  },
  grow: {
    flex: 1,
  },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  compactMeta: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingHorizontal: theme.spacing[4],
    paddingBottom: theme.spacing[2],
    minHeight: 36,
  },
}));
