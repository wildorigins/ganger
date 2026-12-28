import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { Plus, Shield } from "lucide-react-native";
import type { ClaudeMcpSettings } from "@ganger/protocol/claude-mcp";
import type { UserMcpServer } from "@ganger/protocol/settings-pages";
import { Switch } from "@/components/ui/switch";
import { PageHeading, SettingRow } from "@/connections/page-parts";
import { useEgress } from "@/network/use-egress";
import { WEIGHT_SEMIBOLD } from "@/shell/frame-type";
import { ClaudeMcpSection } from "./claude-mcp-section";
import { McpServerDialog } from "./mcp-server-dialog";
import { ROLE_LABELS } from "./mcp-server-draft";
import { McpServerRow } from "./mcp-server-row";
import { useSettingsPages, type SettingsPagesControls } from "./use-settings-pages";

const ThemedShield = withUnistyles(Shield, (theme) => ({
  color: theme.colors.foregroundSecondary,
}));

type DialogTarget = { mode: "add" } | { mode: "edit"; name: string };

/** Settings > MCP servers, board 19.31. */
export function McpServersPage({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const controls = useSettingsPages(serverId);
  const { egress } = useEgress(serverId);
  const sandboxed = egress?.enforcement.enforced === true;
  const [dialog, setDialog] = useState<DialogTarget | null>(null);
  const addAction = useMemo(
    () => ({
      label: t("settingsPages.mcp.add"),
      icon: Plus,
      onPress: () => setDialog({ mode: "add" }),
      disabled: !controls.settings,
      quiet: true,
      testID: "mcp-add",
    }),
    [controls.settings, t],
  );
  const closeDialog = useCallback(() => setDialog(null), []);
  const servers = controls.settings?.mcpServers ?? null;
  const claudeMcp = controls.settings?.claudeMcp;
  const editing =
    dialog?.mode === "edit"
      ? (servers?.find((server) => server.name === dialog.name) ?? null)
      : null;

  return (
    <View style={styles.page} testID="mcp-servers-page">
      <PageHeading
        title={t("shell.settingsNav.mcpServers")}
        subtitle={t("shell.pages.mcpServersSubtitle")}
        action={addAction}
      />
      {servers === null ? (
        <Text style={styles.empty}>{controls.loadError ?? t("settingsPages.loading")}</Text>
      ) : null}
      {claudeMcp ? <ClaudeMcpSettingsCard settings={claudeMcp} controls={controls} /> : null}
      {controls.saveError ? <Text style={styles.error}>{controls.saveError}</Text> : null}
      {claudeMcp?.useClaudeServers ? <ClaudeMcpSection serverId={serverId} /> : null}
      {servers && servers.length > 0 ? (
        <>
          <View style={styles.sectionHeading}>
            <Text style={styles.sectionTitle} accessibilityRole="header">
              {t("settingsPages.mcp.yours")}
            </Text>
            <Text style={styles.sectionSubtitle}>{t("settingsPages.mcp.yoursHint")}</Text>
          </View>
          <View style={styles.list}>
            {servers.map((server, index) => (
              <UserServerRow
                key={server.name}
                server={server}
                servers={servers}
                first={index === 0}
                controls={controls}
                onEdit={setDialog}
              />
            ))}
          </View>
          <View style={styles.note}>
            <ThemedShield size={17} strokeWidth={2} />
            <Text style={styles.noteText}>
              {sandboxed ? t("settingsPages.mcp.note") : t("settingsPages.mcp.noteUnsandboxed")}
            </Text>
          </View>
        </>
      ) : null}
      <View style={styles.list}>
        <McpServerRow
          first
          title={t("settingsPages.mcp.ganger")}
          subtitle={t("settingsPages.mcp.gangerHint")}
          origin={t("settingsPages.mcp.builtIn")}
          tone="success"
          status={t("settingsPages.mcp.plannerOnly")}
          testID="mcp-builtin-ganger"
        >
          <Switch
            value
            disabled
            accessibilityLabel={t("settingsPages.mcp.ganger")}
            style={styles.alwaysOn}
          />
        </McpServerRow>
      </View>
      {dialog && servers ? (
        <McpServerDialog
          editing={editing}
          servers={servers}
          onSave={controls.save}
          onClose={closeDialog}
        />
      ) : null}
    </View>
  );
}

function ClaudeMcpSettingsCard({
  settings,
  controls,
}: {
  settings: ClaudeMcpSettings;
  controls: SettingsPagesControls;
}) {
  const { t } = useTranslation();
  const { save, saving } = controls;
  const setUse = useCallback(
    (useClaudeServers: boolean) => void save({ claudeMcp: { useClaudeServers } }),
    [save],
  );
  const setShare = useCallback(
    (shareOwnServers: boolean) => void save({ claudeMcp: { shareOwnServers } }),
    [save],
  );
  return (
    <View style={styles.list}>
      <SettingRow
        first
        label={t("settingsPages.mcp.claude.use")}
        hint={t("settingsPages.mcp.claude.useHint")}
      >
        <Switch
          value={settings.useClaudeServers}
          onValueChange={setUse}
          disabled={saving}
          accessibilityLabel={t("settingsPages.mcp.claude.use")}
          testID="claude-mcp-use"
        />
      </SettingRow>
      <SettingRow
        first={false}
        label={t("settingsPages.mcp.claude.share")}
        hint={t("settingsPages.mcp.claude.shareHint")}
      >
        <Switch
          value={settings.shareOwnServers}
          onValueChange={setShare}
          disabled={saving}
          accessibilityLabel={t("settingsPages.mcp.claude.share")}
          testID="claude-mcp-share"
        />
      </SettingRow>
    </View>
  );
}

/** "docs.example.dev · search framework docs": where an online server lives, then what it does. */
export function serverSubtitle(server: UserMcpServer): string {
  if (server.transport.type === "stdio") return server.description || server.transport.command;
  let host = server.transport.url;
  try {
    host = new URL(server.transport.url).host;
  } catch {
    // An address that does not parse shows as typed.
  }
  return server.description ? `${host} · ${server.description}` : host;
}

function UserServerRow({
  server,
  servers,
  first,
  controls,
  onEdit,
}: {
  server: UserMcpServer;
  servers: UserMcpServer[];
  first: boolean;
  controls: SettingsPagesControls;
  onEdit: (target: DialogTarget) => void;
}) {
  const { t } = useTranslation();
  const { save } = controls;
  const handleToggle = useCallback(
    (enabled: boolean) => {
      void save({
        mcpServers: servers.map((candidate) =>
          candidate.name === server.name ? Object.assign({}, candidate, { enabled }) : candidate,
        ),
      });
    },
    [save, server.name, servers],
  );
  const handleEdit = useCallback(
    () => onEdit({ mode: "edit", name: server.name }),
    [onEdit, server.name],
  );
  const online = server.transport.type !== "stdio";
  return (
    <McpServerRow
      first={first}
      title={server.name}
      subtitle={serverSubtitle(server)}
      origin={t(online ? "settingsPages.mcp.online" : "settingsPages.mcp.onThisPc")}
      tone={server.enabled ? "success" : "muted"}
      status={server.roles.map((role) => t(ROLE_LABELS[role])).join(", ")}
      onPress={handleEdit}
      pressLabel={t("settingsPages.mcp.edit", { name: server.name })}
      testID={`mcp-server-${server.name}`}
    >
      <Switch
        value={server.enabled}
        onValueChange={handleToggle}
        disabled={controls.saving}
        accessibilityLabel={t("settingsPages.mcp.toggle", { name: server.name })}
        testID={`mcp-server-${server.name}-switch`}
      />
    </McpServerRow>
  );
}

const styles = StyleSheet.create((theme) => ({
  page: {
    gap: 14,
  },
  // Ganger's own server cannot be turned off, but it is on, so it is not greyed out.
  alwaysOn: {
    opacity: 1,
  },
  sectionHeading: {
    gap: 3,
    marginTop: 8,
  },
  sectionTitle: {
    color: theme.colors.foreground,
    fontSize: 17 * theme.textScale,
    fontWeight: WEIGHT_SEMIBOLD,
  },
  sectionSubtitle: {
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
  note: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  noteText: {
    flex: 1,
    minWidth: 0,
    color: theme.colors.foregroundSecondary,
    fontSize: 12.5 * theme.textScale,
    lineHeight: 18.75,
  },
}));
