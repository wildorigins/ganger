import { useCallback, useState } from "react";
import { Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { SquareTerminal } from "lucide-react-native";
import { OPEN_IN_TERMINAL_LABEL } from "@ganger/protocol/agent-labels";
import { Button } from "@/components/ui/button";
import { mutedIconColorMapping } from "@/components/ui/icon-color";
import { useToast } from "@/contexts/toast-context";
import { useHostRuntimeClient } from "@/runtime/host-runtime";
import { useSessionStore } from "@/stores/session-store";
import { toErrorMessage } from "@/utils/error-messages";

const ThemedTerminal = withUnistyles(SquareTerminal, mutedIconColorMapping);

/** The terminal a chat is open in, or null while Ganger has it. */
export function useChatTerminalId(serverId: string, agentId: string): string | null {
  return useSessionStore(
    (state) =>
      state.sessions[serverId]?.agents?.get(agentId)?.labels[OPEN_IN_TERMINAL_LABEL] ?? null,
  );
}

/** Stands where the composer does while the chat is in its own terminal. */
export function OpenInTerminalBar({ serverId, agentId }: { serverId: string; agentId: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const client = useHostRuntimeClient(serverId);
  const [isReturning, setIsReturning] = useState(false);
  const bringBack = useCallback(() => {
    if (!client) return;
    setIsReturning(true);
    void client
      .closeAgentTerminal(agentId)
      .catch((error: unknown) => toast.error(toErrorMessage(error)))
      .finally(() => setIsReturning(false));
  }, [agentId, client, toast]);
  return (
    <View style={styles.bar} testID="open-in-terminal-bar">
      <ThemedTerminal size={16} />
      <Text style={styles.text}>{t("chatScreens.terminal.open")}</Text>
      <Button
        variant="secondary"
        size="sm"
        onPress={bringBack}
        disabled={isReturning}
        testID="bring-back-from-terminal"
      >
        {t("chatScreens.terminal.bringBack")}
      </Button>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  bar: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
    width: "100%",
    maxWidth: theme.contentMaxWidth,
    marginHorizontal: "auto",
    paddingHorizontal: theme.spacing[6],
    paddingVertical: theme.spacing[4],
  },
  text: {
    flex: 1,
    minWidth: 0,
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
  },
}));
