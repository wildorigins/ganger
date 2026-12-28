import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import type { ClaudeMcpServer } from "@ganger/protocol/claude-mcp";
import { Switch } from "@/components/ui/switch";
import { LinkButton, SelectBox } from "@/connections/page-parts";
import { useHostProjects } from "@/projects/host-projects";
import { WEIGHT_SEMIBOLD } from "@/shell/frame-type";
import { claudeMcpStatus, folderName, sortByOrigin, type ClaudeMcpAction } from "./claude-mcp-view";
import { McpServerRow } from "./mcp-server-row";
import { useClaudeMcp, type ClaudeMcpControls } from "./use-claude-mcp";

const ACTION_LABELS: Record<ClaudeMcpAction, string> = {
  allow: "settingsPages.mcp.claude.allow",
  open: "settingsPages.mcp.claude.open",
  sign_in: "settingsPages.mcp.claude.signIn",
};

const ORIGIN_LABELS: Record<string, string> = {
  claude_ai: "settingsPages.mcp.claude.origin.claudeAi",
  own: "settingsPages.mcp.claude.origin.own",
  project: "settingsPages.mcp.claude.origin.project",
};

/** The servers Claude Code has, for one project: its switches are kept per project. */
export function ClaudeMcpSection({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const serverIds = useMemo(() => [serverId], [serverId]);
  const projects = useHostProjects(serverIds);
  const options = useMemo(
    () =>
      projects.flatMap((project) => {
        const folder = project.hosts.find((host) => host.serverId === serverId)?.iconWorkingDir;
        return folder ? [{ value: folder, label: project.projectName }] : [];
      }),
    [projects, serverId],
  );
  const [chosen, setChosen] = useState<string | null>(null);
  const folder = options.some((option) => option.value === chosen)
    ? chosen
    : (options[0]?.value ?? null);
  // Without a project there are still the user's own servers, which the home folder shows.
  const controls = useClaudeMcp(serverId, folder ?? "~", true);
  const { state, refreshing, refresh } = controls;
  const handleRefresh = useCallback(() => void refresh(), [refresh]);
  return (
    <View style={styles.section} testID="claude-mcp-section">
      <View style={styles.heading}>
        <View style={styles.headingText}>
          <Text style={styles.title} accessibilityRole="header">
            {t("settingsPages.mcp.claude.title")}
          </Text>
          <Text style={styles.hint}>
            {state
              ? `${t("settingsPages.mcp.claude.count", { count: state.servers.length })} ${t("settingsPages.mcp.claude.hint")}`
              : t("settingsPages.mcp.claude.hint")}
          </Text>
        </View>
        {folder ? (
          <SelectBox
            value={folder}
            options={options}
            onChange={setChosen}
            width={180}
            title={t("settingsPages.mcp.claude.project")}
            testID="claude-mcp-project"
          />
        ) : null}
        <LinkButton
          label={t(
            refreshing ? "settingsPages.mcp.claude.refreshing" : "settingsPages.mcp.claude.refresh",
          )}
          onPress={handleRefresh}
          disabled={refreshing || !state}
          testID="claude-mcp-refresh"
        />
      </View>
      {state?.connectorsOff ? (
        <View style={styles.notice} testID="claude-mcp-connectors-off">
          <Text style={styles.noticeText}>
            {state.connectorsOff === "signed_out"
              ? t("settingsPages.mcp.claude.signedOut")
              : t("settingsPages.mcp.claude.connectorsOff", { name: state.connectorsOff })}
          </Text>
        </View>
      ) : null}
      {controls.error ? <Text style={styles.error}>{controls.error}</Text> : null}
      {state || !controls.error ? (
        <View style={styles.list}>
          {state && state.servers.length > 0 ? (
            sortByOrigin(state.servers).map((server, index) => (
              <ClaudeServerRow
                key={server.name}
                server={server}
                project={state.project}
                first={index === 0}
                controls={controls}
              />
            ))
          ) : (
            <Text style={styles.empty}>
              {t(state ? "settingsPages.mcp.claude.none" : "settingsPages.mcp.claude.asking")}
            </Text>
          )}
        </View>
      ) : null}
    </View>
  );
}

function ClaudeServerRow({
  server,
  project,
  first,
  controls,
}: {
  server: ClaudeMcpServer;
  project: string;
  first: boolean;
  controls: ClaudeMcpControls;
}) {
  const { t } = useTranslation();
  const { setEnabled, allow, signIn, pendingServer, refreshing } = controls;
  const busy = pendingServer !== null || refreshing;
  const status = claudeMcpStatus(server);
  const handleToggle = useCallback(
    (enabled: boolean) => void setEnabled(server, enabled),
    [server, setEnabled],
  );
  const handleAction = useCallback(() => {
    void (status.action === "allow" ? allow(server) : signIn(server));
  }, [allow, server, signIn, status.action]);
  const subtitle = [
    server.origin === "claude_ai"
      ? t("settingsPages.mcp.claude.connector")
      : (server.host ?? server.command),
    server.plugin ? t("settingsPages.mcp.claude.fromPlugin", { name: server.plugin }) : null,
    server.origin === "project"
      ? t("settingsPages.mcp.claude.fromProject", { name: folderName(project) })
      : null,
    server.tools === null ? null : t("settingsPages.mcp.claude.tools", { count: server.tools }),
    // A server that downloads itself needs addresses its own row would not name.
    server.command && server.blockedHosts.length > 0 ? server.blockedHosts.join(", ") : null,
  ].filter(Boolean);
  return (
    <McpServerRow
      first={first}
      title={server.label}
      subtitle={subtitle.join(" · ")}
      detail={server.status === "failed" ? server.error : null}
      origin={t(ORIGIN_LABELS[server.origin] ?? ORIGIN_LABELS.own)}
      tone={status.tone}
      status={t(`settingsPages.mcp.claude.status.${status.label}`)}
      actionLabel={status.action ? t(ACTION_LABELS[status.action]) : undefined}
      onAction={handleAction}
      actionDisabled={busy}
      actionTestID={`claude-mcp-${server.name}-action`}
      testID={`claude-mcp-${server.name}`}
    >
      <Switch
        value={server.enabled}
        onValueChange={handleToggle}
        disabled={busy}
        accessibilityLabel={t("settingsPages.mcp.toggle", { name: server.label })}
        testID={`claude-mcp-${server.name}-switch`}
      />
    </McpServerRow>
  );
}

const styles = StyleSheet.create((theme) => ({
  section: {
    gap: 14,
  },
  heading: {
    flexDirection: "row",
    alignItems: "flex-end",
    flexWrap: "wrap",
    gap: 12,
  },
  headingText: {
    flex: 1,
    minWidth: 220,
    gap: 3,
  },
  title: {
    color: theme.colors.foreground,
    fontSize: 17 * theme.textScale,
    fontWeight: WEIGHT_SEMIBOLD,
  },
  hint: {
    color: theme.colors.foregroundSecondary,
    fontSize: 12.5 * theme.textScale,
  },
  list: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.colors.border,
    overflow: "hidden",
  },
  empty: {
    color: theme.colors.foregroundSecondary,
    fontSize: 12.5 * theme.textScale,
    padding: 16,
  },
  error: {
    color: theme.colors.statusDanger,
    fontSize: 12.5 * theme.textScale,
  },
  notice: {
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.colors.statusWarning,
  },
  noticeText: {
    color: theme.colors.foreground,
    fontSize: 12.5 * theme.textScale,
    lineHeight: 18.75,
  },
}));
