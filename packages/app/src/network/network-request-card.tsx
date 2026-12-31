import { useCallback, useState } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import type { DaemonClient } from "@ganger/client/internal/daemon-client";
import { NETWORK_REQUEST_ACTION } from "@ganger/protocol/network-request";
import { JobIcon } from "@/board/job-icons";
import { PillButton } from "@/board/pill-button";
import { isWeb } from "@/constants/platform";
import { useToast } from "@/contexts/toast-api-context";
import { CODE_SURFACE_DATASET } from "@/styles/code-surface";

type Answer = keyof typeof NETWORK_REQUEST_ACTION;

/**
 * An agent wants an address that is not on the Network list. The address is shown as the proxy
 * got it and in full, so a lookalike name shows as its xn-- form and a long one can't hide its end.
 */
export function NetworkRequestCard({
  client,
  agentId,
  requestId,
  host,
}: {
  client: DaemonClient | null;
  agentId: string;
  requestId: string;
  host: string;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const [busy, setBusy] = useState<Answer | null>(null);
  const answer = useCallback(
    async (choice: Answer) => {
      if (!client) return;
      setBusy(choice);
      const selectedActionId = NETWORK_REQUEST_ACTION[choice];
      try {
        await client.respondToPermissionAndWait(
          agentId,
          requestId,
          choice === "deny"
            ? { behavior: "deny", selectedActionId, message: "Denied by user" }
            : { behavior: "allow", selectedActionId },
          15000,
        );
      } catch (error) {
        toast.error(error instanceof Error ? error.message : t("job.permission.failed"));
        setBusy(null);
      }
    },
    [agentId, client, requestId, t, toast],
  );
  const once = useCallback(() => void answer("once"), [answer]);
  const always = useCallback(() => void answer("always"), [answer]);
  const deny = useCallback(() => void answer("deny"), [answer]);
  return (
    <View style={styles.card} testID="network-request">
      <View style={styles.titleRow}>
        <JobIcon name="globe" size={16} tone="warning" />
        <Text style={styles.title}>{t("network.request.title")}</Text>
      </View>
      <View style={styles.address}>
        <Text selectable style={styles.addressText} dataSet={CODE_SURFACE_DATASET}>
          {host}
        </Text>
      </View>
      <Text style={styles.note}>{t("network.request.note")}</Text>
      <View style={styles.buttons}>
        <PillButton
          variant="primary"
          height={32}
          label={t("network.request.once")}
          onPress={once}
          busy={busy === "once"}
          disabled={busy !== null}
          testID="network-request-once"
        />
        <PillButton
          height={32}
          label={t("network.request.always")}
          onPress={always}
          busy={busy === "always"}
          disabled={busy !== null}
          testID="network-request-always"
        />
        <PillButton
          height={32}
          label={t("network.request.no")}
          onPress={deny}
          busy={busy === "deny"}
          disabled={busy !== null}
          testID="network-request-no"
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  card: {
    gap: 10,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surfaceCard,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  title: {
    flexShrink: 1,
    fontSize: 13 * theme.textScale,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
  },
  address: {
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surfaceField,
  },
  addressText: {
    fontFamily: theme.fontFamily.mono,
    fontSize: 12.5 * theme.textScale,
    lineHeight: 20,
    color: theme.colors.foreground,
    writingDirection: "ltr",
    ...(isWeb ? { overflowWrap: "anywhere" as const } : {}),
  },
  note: {
    fontSize: 12.5 * theme.textScale,
    lineHeight: 18,
    color: theme.colors.foregroundSecondary,
  },
  buttons: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
}));
