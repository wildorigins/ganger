import { useCallback, useMemo, useState } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { StyleSheet } from "react-native-unistyles";
import type { AgentPermissionRequest } from "@ganger/protocol/agent-types";
import {
  classifyJobCommand,
  installRegistryHost,
  type JobAction,
  type JobPermissions,
} from "@ganger/protocol/jobs";
import { networkRequestHost } from "@ganger/protocol/network-request";
import { PermissionRequestCard } from "@/agent-stream/view";
import { useToast } from "@/contexts/toast-api-context";
import { NetworkRequestCard } from "@/network/network-request-card";
import { useEgress } from "@/network/use-egress";
import { CODE_SURFACE_DATASET } from "@/styles/code-surface";
import { useHostRuntimeClient } from "@/runtime/host-runtime";
import type { Agent } from "@/stores/session-store";
import { JobIcon } from "@/board/job-icons";
import { isHostAllowed } from "@/board/job-timeline";
import { PillButton } from "@/board/pill-button";

interface ToolAsk {
  title: string;
  /** What the agent wants to run or change, shown as code. */
  subject: string;
  action: JobAction | null;
  host: string | null;
}

/** The kinds of request the job card explains; anything else uses the chat's own card. */
export function describeToolAsk(
  request: AgentPermissionRequest,
  providerLabel: string,
  t: TFunction,
): ToolAsk | null {
  if (request.kind !== "tool" || !request.detail) return null;
  const detail = request.detail;
  const agent = providerLabel;
  if (detail.type === "shell") {
    return {
      title: t("job.permission.runCommand", { agent }),
      subject: detail.command,
      action: classifyJobCommand(detail.command),
      host: installRegistryHost(detail.command),
    };
  }
  if (detail.type === "edit" || detail.type === "write") {
    return {
      title: t(detail.type === "edit" ? "job.permission.editFile" : "job.permission.writeFile", {
        agent,
      }),
      subject: detail.filePath,
      action: "edit",
      host: null,
    };
  }
  return null;
}

/**
 * A permission request inside the job's chat: what the agent wants, why Ganger is asking (the
 * job's level for that kind of action) and where it would reach, with the three answers.
 */
export function JobPermissionCard({
  agent,
  request,
  providerLabel,
  permissions,
  onAlwaysAllow,
}: {
  agent: Agent;
  request: AgentPermissionRequest;
  providerLabel: string;
  permissions: JobPermissions | null;
  onAlwaysAllow: (request: AgentPermissionRequest) => Promise<void>;
}) {
  const { t } = useTranslation();
  const client = useHostRuntimeClient(agent.serverId);
  const ask = describeToolAsk(request, providerLabel, t);
  const permission = useMemo(
    () => ({ key: request.id, agentId: agent.id, request }),
    [agent.id, request],
  );
  const host = networkRequestHost(request);
  if (host) {
    return (
      <NetworkRequestCard client={client} agentId={agent.id} requestId={request.id} host={host} />
    );
  }
  if (!ask) return <PermissionRequestCard permission={permission} client={client} />;
  return (
    <ToolAskCard
      agent={agent}
      request={request}
      ask={ask}
      permissions={permissions}
      onAlwaysAllow={onAlwaysAllow}
    />
  );
}

function ToolAskCard({
  agent,
  request,
  ask,
  permissions,
  onAlwaysAllow,
}: {
  agent: Agent;
  request: AgentPermissionRequest;
  ask: ToolAsk;
  permissions: JobPermissions | null;
  onAlwaysAllow: (request: AgentPermissionRequest) => Promise<void>;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const client = useHostRuntimeClient(agent.serverId);
  const { egress } = useEgress(agent.serverId);
  const [busy, setBusy] = useState<"once" | "always" | "deny" | null>(null);
  const answer = useCallback(
    async (choice: "once" | "always" | "deny") => {
      if (!client) return;
      setBusy(choice);
      try {
        if (choice === "always") await onAlwaysAllow(request);
        await client.respondToPermission(
          agent.id,
          request.id,
          choice === "deny"
            ? { behavior: "deny", message: "Denied by user" }
            : { behavior: "allow" },
        );
      } catch (error) {
        toast.error(error instanceof Error ? error.message : t("job.permission.failed"));
        setBusy(null);
      }
    },
    [agent.id, client, onAlwaysAllow, request, t, toast],
  );
  const allowOnce = useCallback(() => void answer("once"), [answer]);
  const always = useCallback(() => void answer("always"), [answer]);
  const deny = useCallback(() => void answer("deny"), [answer]);
  const notes: string[] = [];
  if (ask.action && permissions?.[ask.action] === "ask") {
    notes.push(t("job.permission.askFirst", { action: t(`job.permission.actions.${ask.action}`) }));
  }
  if (ask.host && egress) {
    notes.push(
      t(
        isHostAllowed(ask.host, egress.allowed)
          ? "job.permission.onList"
          : "job.permission.offList",
        {
          host: ask.host,
        },
      ),
    );
  }
  return (
    <View style={styles.card} testID="job-permission">
      <View style={styles.titleRow}>
        <JobIcon name="terminal" size={16} tone="warning" />
        <Text numberOfLines={1} style={styles.title}>
          {ask.title}
        </Text>
      </View>
      <View style={styles.code}>
        <Text style={styles.codeText} dataSet={CODE_SURFACE_DATASET}>
          {ask.subject}
        </Text>
      </View>
      {notes.length > 0 ? <Text style={styles.note}>{notes.join(" ")}</Text> : null}
      <View style={styles.buttons}>
        <PillButton
          variant="primary"
          height={32}
          label={t("job.permission.allowOnce")}
          onPress={allowOnce}
          busy={busy === "once"}
          disabled={busy !== null}
          testID="job-permission-allow"
        />
        {ask.action ? (
          <PillButton
            height={32}
            label={t("job.permission.always")}
            onPress={always}
            busy={busy === "always"}
            disabled={busy !== null}
          />
        ) : null}
        <PillButton
          height={32}
          label={t("job.permission.deny")}
          onPress={deny}
          busy={busy === "deny"}
          disabled={busy !== null}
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
  code: {
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surfaceField,
  },
  codeText: {
    fontFamily: theme.fontFamily.mono,
    fontSize: 12.5 * theme.textScale,
    lineHeight: 20,
    color: theme.colors.foreground,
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
