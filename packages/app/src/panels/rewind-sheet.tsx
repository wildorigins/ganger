import { useCallback, useMemo, useState } from "react";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/shallow";
import { AdaptiveModalSheet } from "@/components/adaptive-modal-sheet";
import { useRewindAgentMutation } from "@/components/rewind/use-rewind-agent-mutation";
import {
  useRewindCapabilities,
  type RewindMode,
} from "@/components/rewind/use-rewind-capabilities";
import { Button } from "@/components/ui/button";
import { PressHighlight } from "@/components/ui/press-highlight";
import { useHostRuntimeClient } from "@/runtime/host-runtime";
import { useSessionStore } from "@/stores/session-store";
import type { UserMessageItem } from "@/types/stream";
import { formatTimeAgo } from "@/utils/time";
import { listRewindTargets } from "./rewind-targets";

function MessageRow({
  message,
  onSelect,
}: {
  message: UserMessageItem;
  onSelect: (message: UserMessageItem) => void;
}) {
  const press = useCallback(() => onSelect(message), [message, onSelect]);
  return (
    <PressHighlight
      accessibilityRole="button"
      onPress={press}
      style={styles.row}
      testID="rewind-message"
    >
      <Text style={styles.message} numberOfLines={2}>
        {message.text}
      </Text>
      <Text style={styles.time}>{formatTimeAgo(message.timestamp)}</Text>
    </PressHighlight>
  );
}

function ModeButton({
  mode,
  label,
  disabled,
  onPress,
}: {
  mode: RewindMode;
  label: string;
  disabled: boolean;
  onPress: (mode: RewindMode) => void;
}) {
  const press = useCallback(() => onPress(mode), [mode, onPress]);
  return (
    <Button variant="outline" onPress={press} disabled={disabled} testID={`rewind-${mode}`}>
      {label}
    </Button>
  );
}

function RewindChoice({
  serverId,
  agentId,
  message,
  onBack,
  onDone,
}: {
  serverId: string;
  agentId: string;
  message: UserMessageItem;
  onBack: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const client = useHostRuntimeClient(serverId);
  const capabilities = useSessionStore(
    (state) => state.sessions[serverId]?.agents?.get(agentId)?.capabilities,
  );
  const labels = useMemo(
    () => ({
      conversation: t("rewind.actions.conversation"),
      files: t("rewind.actions.files"),
      both: t("rewind.actions.both"),
    }),
    [t],
  );
  const modes = useRewindCapabilities(capabilities, labels);
  const { rewindAgent, isPending } = useRewindAgentMutation({
    serverId,
    agentId,
    client,
    messageId: message.messageId,
  });
  const rewind = useCallback(
    (mode: RewindMode) => {
      // The mutation shows what went wrong itself; the sheet stays open so it can be tried again.
      void rewindAgent({ mode, rewoundText: message.text }).then(onDone, () => undefined);
    },
    [message.text, onDone, rewindAgent],
  );
  return (
    <View style={styles.choice}>
      <Text style={styles.quote} numberOfLines={6}>
        {message.text}
      </Text>
      <Text style={styles.hint}>{t("rewind.warning")}</Text>
      <View style={styles.modes}>
        {modes.map(({ mode, label }) => (
          <ModeButton key={mode} mode={mode} label={label} disabled={isPending} onPress={rewind} />
        ))}
        <Button variant="ghost" onPress={onBack} disabled={isPending}>
          {t("common.actions.back")}
        </Button>
      </View>
    </View>
  );
}

/** Pick a message of your own to go back to, then what goes back with it. */
export function RewindSheet({
  serverId,
  agentId,
  visible,
  onClose,
}: {
  serverId: string;
  agentId: string;
  visible: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<UserMessageItem | null>(null);
  const messages = useSessionStore(
    useShallow((state) => {
      const session = state.sessions[serverId];
      return visible
        ? listRewindTargets(
            session?.agentStreamTail.get(agentId) ?? [],
            session?.agentStreamHead.get(agentId) ?? [],
          )
        : [];
    }),
  );
  const back = useCallback(() => setSelected(null), []);
  const close = useCallback(() => {
    setSelected(null);
    onClose();
  }, [onClose]);
  const header = useMemo(() => ({ title: t("chatScreens.rewind.title") }), [t]);
  return (
    <AdaptiveModalSheet
      header={header}
      visible={visible}
      onClose={close}
      desktopMaxWidth={560}
      testID="rewind-sheet"
    >
      {selected ? (
        <RewindChoice
          serverId={serverId}
          agentId={agentId}
          message={selected}
          onBack={back}
          onDone={close}
        />
      ) : (
        <View style={styles.list}>
          <Text style={styles.hint}>
            {t(messages.length > 0 ? "chatScreens.rewind.hint" : "chatScreens.rewind.empty")}
          </Text>
          {messages.map((message) => (
            <MessageRow key={message.id} message={message} onSelect={setSelected} />
          ))}
        </View>
      )}
    </AdaptiveModalSheet>
  );
}

const styles = StyleSheet.create((theme) => ({
  list: {
    gap: theme.spacing[1],
  },
  hint: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
    marginBottom: theme.spacing[2],
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
    minHeight: 40,
    paddingVertical: theme.spacing[2],
  },
  message: {
    flex: 1,
    minWidth: 0,
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
  },
  time: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  choice: {
    gap: theme.spacing[3],
  },
  quote: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
  },
  modes: {
    gap: theme.spacing[2],
  },
}));
