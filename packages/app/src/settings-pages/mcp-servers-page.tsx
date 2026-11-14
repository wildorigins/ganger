import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { Cpu, Globe, Plus, Shield } from "lucide-react-native";
import type { McpServerRole, UserMcpServer } from "@ganger/protocol/settings-pages";
import { Switch } from "@/components/ui/switch";
import { PressHighlight } from "@/components/ui/press-highlight";
import { LetterTile, PageHeading } from "@/connections/page-parts";
import { useEgress } from "@/network/use-egress";
import { useIsCompactFormFactor } from "@/constants/layout";
import { WEIGHT_MEDIUM, WEIGHT_SEMIBOLD } from "@/shell/frame-type";
import { McpServerDialog } from "./mcp-server-dialog";
import { ROLE_LABELS } from "./mcp-server-draft";
import { useSettingsPages, type SettingsPagesControls } from "./use-settings-pages";

const ThemedCpu = withUnistyles(Cpu, (theme) => ({ color: theme.colors.foregroundSecondary }));
const ThemedGlobe = withUnistyles(Globe, (theme) => ({ color: theme.colors.foregroundSecondary }));
const ThemedShield = withUnistyles(Shield, (theme) => ({
  color: theme.colors.foregroundSecondary,
}));

type DialogTarget = { mode: "add" } | { mode: "edit"; name: string };

/** Settings > MCP servers, board 19.18. */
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
      testID: "mcp-add",
    }),
    [controls.settings, t],
  );
  const closeDialog = useCallback(() => setDialog(null), []);
  const servers = controls.settings?.mcpServers ?? null;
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
      <SectionHeading
        title={t("settingsPages.mcp.builtIn")}
        subtitle={t("settingsPages.mcp.builtInHint")}
      />
      <View style={styles.list}>
        <ServerRowFrame
          first
          letter="G"
          title={t("settingsPages.mcp.ganger")}
          subtitle={t("settingsPages.mcp.gangerHint")}
          online={false}
          roles={BUILT_IN_ROLES}
          testID="mcp-builtin-ganger"
        >
          <Switch
            value
            disabled
            accessibilityLabel={t("settingsPages.mcp.ganger")}
            style={styles.alwaysOn}
          />
        </ServerRowFrame>
      </View>
      <SectionHeading
        title={t("settingsPages.mcp.yours")}
        subtitle={t("settingsPages.mcp.yoursHint")}
      />
      {servers === null ? (
        <Text style={styles.empty}>{controls.loadError ?? t("settingsPages.loading")}</Text>
      ) : (
        <View style={styles.list}>
          {servers.length === 0 ? (
            <Text style={styles.empty}>{t("settingsPages.mcp.none")}</Text>
          ) : (
            servers.map((server, index) => (
              <UserServerRow
                key={server.name}
                server={server}
                servers={servers}
                first={index === 0}
                controls={controls}
                onEdit={setDialog}
              />
            ))
          )}
        </View>
      )}
      {controls.saveError ? <Text style={styles.error}>{controls.saveError}</Text> : null}
      <View style={styles.note}>
        <ThemedShield size={17} strokeWidth={2} />
        <Text style={styles.noteText}>
          {sandboxed ? t("settingsPages.mcp.note") : t("settingsPages.mcp.noteUnsandboxed")}
        </Text>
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

const BUILT_IN_ROLES: McpServerRole[] = ["planner"];

function SectionHeading({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <View style={styles.sectionHeading}>
      <Text style={styles.sectionTitle} accessibilityRole="header">
        {title}
      </Text>
      <Text style={styles.sectionSubtitle}>{subtitle}</Text>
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
  return (
    <ServerRowFrame
      first={first}
      letter={server.name.charAt(0).toUpperCase()}
      title={server.name}
      subtitle={serverSubtitle(server)}
      online={server.transport.type !== "stdio"}
      roles={server.roles}
      onPress={handleEdit}
      testID={`mcp-server-${server.name}`}
    >
      <Switch
        value={server.enabled}
        onValueChange={handleToggle}
        disabled={controls.saving}
        accessibilityLabel={t("settingsPages.mcp.toggle", { name: server.name })}
        testID={`mcp-server-${server.name}-switch`}
      />
    </ServerRowFrame>
  );
}

function ServerRowFrame({
  first,
  letter,
  title,
  subtitle,
  online,
  roles,
  onPress,
  children,
  testID,
}: {
  first: boolean;
  letter: string;
  title: string;
  subtitle: string;
  online: boolean;
  roles: McpServerRole[];
  onPress?: () => void;
  children: React.ReactNode;
  testID?: string;
}) {
  const { t } = useTranslation();
  const rowStyle = useCallback(
    ({ hovered }: { hovered?: boolean }) => [
      styles.row,
      first ? null : styles.rowDivider,
      hovered && onPress ? styles.rowHovered : null,
    ],
    [first, onPress],
  );
  const Where = online ? ThemedGlobe : ThemedCpu;
  // A phone has no room for where the server runs and who gets it; the dialog shows both.
  const isCompact = useIsCompactFormFactor();
  return (
    <PressHighlight
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? "button" : undefined}
      accessibilityLabel={onPress ? t("settingsPages.mcp.edit", { name: title }) : undefined}
      style={rowStyle}
      testID={testID}
    >
      <LetterTile letter={letter} />
      <View style={styles.rowText}>
        <Text style={styles.rowTitle} numberOfLines={1}>
          {title}
        </Text>
        <Text style={styles.rowSubtitle} numberOfLines={1}>
          {subtitle}
        </Text>
      </View>
      {isCompact ? null : (
        <>
          <View style={styles.where}>
            <Where size={14} strokeWidth={2} />
            <Text style={styles.whereLabel} numberOfLines={1}>
              {online ? t("settingsPages.mcp.online") : t("settingsPages.mcp.onThisPc")}
            </Text>
          </View>
          <View style={styles.roles}>
            {roles.map((role) => (
              <View key={role} style={styles.chip}>
                <Text style={styles.chipLabel} numberOfLines={1}>
                  {t(ROLE_LABELS[role])}
                </Text>
              </View>
            ))}
          </View>
        </>
      )}
      {children}
    </PressHighlight>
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
    fontSize: 17,
    fontWeight: WEIGHT_SEMIBOLD,
  },
  sectionSubtitle: {
    color: theme.colors.foregroundSecondary,
    fontSize: 12.5,
  },
  list: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.colors.border,
    overflow: "hidden",
  },
  row: {
    height: 60,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
  },
  rowDivider: {
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
  },
  rowHovered: {
    backgroundColor: theme.colors.surfaceCardHover,
  },
  rowText: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  rowTitle: {
    color: theme.colors.foreground,
    fontSize: 14,
    fontWeight: WEIGHT_MEDIUM,
  },
  rowSubtitle: {
    color: theme.colors.foregroundSecondary,
    fontSize: 12.5,
  },
  where: {
    width: 120,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  whereLabel: {
    color: theme.colors.foregroundSecondary,
    fontSize: 12.5,
  },
  roles: {
    width: 230,
    flexDirection: "row",
    gap: 6,
  },
  chip: {
    height: 22,
    paddingHorizontal: 8,
    borderRadius: 6,
    backgroundColor: theme.colors.border,
    justifyContent: "center",
  },
  chipLabel: {
    color: theme.colors.foregroundSecondary,
    fontSize: 11.5,
  },
  empty: {
    color: theme.colors.foregroundSecondary,
    fontSize: 12.5,
    padding: 16,
  },
  error: {
    color: theme.colors.statusDanger,
    fontSize: 12.5,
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
    fontSize: 12.5,
    lineHeight: 18.75,
  },
}));
