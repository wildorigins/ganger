import { useCallback, useMemo, type ReactNode } from "react";
import { Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { Check } from "lucide-react-native";
import type { AgentSessionDetailsPayload } from "@ganger/protocol/messages";
import { AdaptiveModalSheet } from "@/components/adaptive-modal-sheet";
import { mutedIconColorMapping } from "@/components/ui/icon-color";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { PressHighlight } from "@/components/ui/press-highlight";
import { StatusBadge } from "@/components/ui/status-badge";
import { useToast } from "@/contexts/toast-context";
import { useFetchQuery } from "@/data/query";
import { useHostRuntimeClient } from "@/runtime/host-runtime";
import { toErrorMessage } from "@/utils/error-messages";
import { describeContext, formatTokens } from "./chat-context";

/** The screens Ganger draws for commands that only have one in Claude Code's terminal. */
export type ChatScreen = "context" | "subagents" | "output-styles";

const TITLE_KEYS = {
  context: "chatScreens.context.title",
  subagents: "chatScreens.subagents.title",
  "output-styles": "chatScreens.outputStyles.title",
} as const satisfies Record<ChatScreen, string>;

const ThemedCheck = withUnistyles(Check, mutedIconColorMapping);
const ThemedSpinner = withUnistyles(LoadingSpinner, mutedIconColorMapping);

function detailsQueryKey(serverId: string, agentId: string) {
  return ["agentSessionDetails", serverId, agentId] as const;
}

function ContextScreen({ details }: { details: AgentSessionDetailsPayload }) {
  const { t } = useTranslation();
  const { context } = details;
  const parts = useMemo(() => describeContext(context), [context]);
  return (
    <View style={styles.list}>
      <Text style={styles.summary}>
        {t("chatScreens.context.used", {
          used: formatTokens(context.usedTokens),
          max: formatTokens(context.maxTokens),
        })}
      </Text>
      {parts.map((part) => (
        <View key={part.name} style={styles.row}>
          <Text style={styles.name}>{part.name}</Text>
          <Text style={styles.number}>{part.share}</Text>
          <Text style={styles.tokens}>{part.tokens}</Text>
        </View>
      ))}
      {context.memoryFiles.length > 0 ? (
        <Text style={styles.heading}>{t("chatScreens.context.memoryFiles")}</Text>
      ) : null}
      {context.memoryFiles.map((file) => (
        <View key={file.path} style={styles.row}>
          <Text style={styles.path} numberOfLines={1}>
            {file.path}
          </Text>
          <Text style={styles.tokens}>{formatTokens(file.tokens)}</Text>
        </View>
      ))}
    </View>
  );
}

function SubagentsScreen({ details }: { details: AgentSessionDetailsPayload }) {
  const { t } = useTranslation();
  return (
    <View style={styles.list}>
      <Text style={styles.summary}>{t("chatScreens.subagents.hint")}</Text>
      {details.subagents.map((subagent) => (
        <View key={subagent.name} style={styles.block}>
          <View style={styles.titleRow}>
            <Text style={styles.name}>{subagent.name}</Text>
            {subagent.model ? <StatusBadge label={subagent.model} size="xs" /> : null}
          </View>
          <Text style={styles.description} numberOfLines={3}>
            {subagent.description}
          </Text>
        </View>
      ))}
    </View>
  );
}

function OutputStyleRow({
  name,
  selected,
  onSelect,
}: {
  name: string;
  selected: boolean;
  onSelect: (name: string) => void;
}) {
  const press = useCallback(() => onSelect(name), [name, onSelect]);
  const state = useMemo(() => ({ checked: selected }), [selected]);
  return (
    <PressHighlight
      accessibilityRole="radio"
      accessibilityState={state}
      onPress={press}
      style={styles.option}
      testID={`output-style-${name}`}
    >
      <Text style={styles.name}>{name}</Text>
      {selected ? <ThemedCheck size={16} /> : null}
    </PressHighlight>
  );
}

function OutputStylesScreen({
  details,
  onSelect,
}: {
  details: AgentSessionDetailsPayload;
  onSelect: (name: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <View style={styles.list} accessibilityRole="radiogroup">
      <Text style={styles.summary}>{t("chatScreens.outputStyles.hint")}</Text>
      {details.outputStyles.map((name) => (
        <OutputStyleRow
          key={name}
          name={name}
          selected={name === details.outputStyle}
          onSelect={onSelect}
        />
      ))}
    </View>
  );
}

export function ChatScreenSheet({
  serverId,
  agentId,
  screen,
  onClose,
}: {
  serverId: string;
  agentId: string;
  screen: ChatScreen | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const client = useHostRuntimeClient(serverId);
  const queryClient = useQueryClient();
  const query = useFetchQuery({
    queryKey: detailsQueryKey(serverId, agentId),
    queryFn: async () => {
      if (!client) throw new Error(t("common.errors.daemonClientUnavailable"));
      return client.getAgentSessionDetails(agentId);
    },
    enabled: screen !== null && client !== null,
    dataShape: "value",
    // The context moves with every turn, so each opening asks again.
    staleTimeMs: 0,
    retry: false,
  });
  const details = query.data ?? null;

  const selectStyle = useCallback(
    (name: string) => {
      if (!client) return;
      const key = detailsQueryKey(serverId, agentId);
      void client
        .setAgentOptions(agentId, { output_style: name })
        .then(() => {
          queryClient.setQueryData<AgentSessionDetailsPayload | null>(key, (current) =>
            current ? { ...current, outputStyle: name } : current,
          );
          onClose();
          return undefined;
        })
        .catch((error: unknown) => toast.error(toErrorMessage(error)));
    },
    [agentId, client, onClose, queryClient, serverId, toast],
  );

  const title = screen ? t(TITLE_KEYS[screen]) : "";
  const header = useMemo(() => ({ title }), [title]);

  let body: ReactNode = (
    <View style={styles.loading}>
      <ThemedSpinner size="small" />
    </View>
  );
  if (query.error) body = <Text style={styles.summary}>{toErrorMessage(query.error)}</Text>;
  else if (details && screen === "context") body = <ContextScreen details={details} />;
  else if (details && screen === "subagents") body = <SubagentsScreen details={details} />;
  else if (details) body = <OutputStylesScreen details={details} onSelect={selectStyle} />;

  return (
    <AdaptiveModalSheet
      header={header}
      visible={screen !== null}
      onClose={onClose}
      desktopMaxWidth={560}
      testID={screen ? `chat-screen-${screen}` : undefined}
    >
      {body}
    </AdaptiveModalSheet>
  );
}

const styles = StyleSheet.create((theme) => ({
  list: {
    gap: theme.spacing[2],
  },
  loading: {
    alignItems: "center",
    paddingVertical: theme.spacing[8],
  },
  summary: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
    marginBottom: theme.spacing[2],
  },
  heading: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.medium,
    marginTop: theme.spacing[3],
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
    minHeight: 28,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  block: {
    gap: theme.spacing[1],
    paddingVertical: theme.spacing[2],
  },
  option: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 40,
  },
  name: {
    flexShrink: 1,
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
  },
  path: {
    flex: 1,
    minWidth: 0,
    color: theme.colors.foreground,
    fontFamily: theme.fontFamily.mono,
    fontSize: theme.fontSize.sm,
  },
  description: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  number: {
    flex: 1,
    textAlign: "right",
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  tokens: {
    minWidth: 56,
    textAlign: "right",
    color: theme.colors.foregroundMuted,
    fontFamily: theme.fontFamily.mono,
    fontSize: theme.fontSize.sm,
  },
}));
