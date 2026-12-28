import { CODE_SURFACE_DATASET } from "@/styles/code-surface";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { Check, Shield } from "lucide-react-native";
import {
  MCP_SERVER_ROLES,
  type McpServerRole,
  type SettingsPagesPatch,
  type UserMcpServer,
} from "@ganger/protocol/settings-pages";
import {
  AdaptiveModalSheet,
  AdaptiveTextInput,
  type SheetHeader,
} from "@/components/adaptive-modal-sheet";
import { Button } from "@/components/ui/button";
import { PressHighlight } from "@/components/ui/press-highlight";
import { ChoiceGroup } from "@/connections/page-parts";
import { confirmDialog } from "@/utils/confirm-dialog";
import {
  draftFrom,
  ROLE_LABELS,
  serverFromDraft,
  type Draft,
  type Where,
} from "./mcp-server-draft";

const ThemedCheck = withUnistyles(Check, (theme) => ({ color: theme.colors.accentForeground }));
const ThemedShield = withUnistyles(Shield, (theme) => ({
  color: theme.colors.foregroundSecondary,
}));

export function McpServerDialog({
  editing,
  servers,
  onSave,
  onClose,
}: {
  editing: UserMcpServer | null;
  servers: UserMcpServer[];
  onSave: (patch: SettingsPagesPatch) => Promise<boolean>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<Draft>(() => draftFrom(editing));
  const [saving, setSaving] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const result = useMemo(() => serverFromDraft(draft, editing), [draft, editing]);
  const nameTaken =
    "server" in result &&
    servers.some(
      (server) =>
        server.name.toLowerCase() === result.server.name.toLowerCase() &&
        server.name !== editing?.name,
    );
  let problem: string | null = null;
  if (nameTaken) problem = t("settingsPages.mcp.dialog.nameTaken");
  else if ("problem" in result) problem = t(`settingsPages.mcp.dialog.problems.${result.problem}`);

  const header = useMemo<SheetHeader>(
    () => ({ title: editing ? editing.name : t("settingsPages.mcp.dialog.title") }),
    [editing, t],
  );
  const whereOptions = useMemo(
    () => [
      { value: "local" as const, label: t("settingsPages.mcp.onThisPc") },
      { value: "online" as const, label: t("settingsPages.mcp.online") },
    ],
    [t],
  );
  const update = useCallback(
    <K extends keyof Draft>(key: K) =>
      (value: Draft[K]) =>
        setDraft((current) => ({ ...current, [key]: value })),
    [],
  );
  const setName = useMemo(() => update("name"), [update]);
  const setDescription = useMemo(() => update("description"), [update]);
  const setCommand = useMemo(() => update("command"), [update]);
  const setUrl = useMemo(() => update("url"), [update]);
  const setExtra = useMemo(() => update("extra"), [update]);
  const setWhere = useCallback(
    (where: Where) => setDraft((current) => ({ ...current, where, extra: "" })),
    [],
  );
  const toggleRole = useCallback((role: McpServerRole) => {
    setDraft((current) => ({
      ...current,
      roles: current.roles.includes(role)
        ? current.roles.filter((candidate) => candidate !== role)
        : MCP_SERVER_ROLES.filter(
            (candidate) => candidate === role || current.roles.includes(candidate),
          ),
    }));
  }, []);

  const handleSave = useCallback(async () => {
    setAttempted(true);
    if (!("server" in result) || nameTaken) return;
    setSaving(true);
    const next = editing
      ? servers.map((server) => (server.name === editing.name ? result.server : server))
      : [...servers, result.server];
    const saved = await onSave({ mcpServers: next });
    setSaving(false);
    if (saved) onClose();
  }, [editing, nameTaken, onClose, onSave, result, servers]);
  const handleSavePress = useCallback(() => void handleSave(), [handleSave]);

  const handleRemove = useCallback(async () => {
    if (!editing) return;
    const confirmed = await confirmDialog({
      title: t("settingsPages.mcp.dialog.removeTitle", { name: editing.name }),
      message: t("settingsPages.mcp.dialog.removeMessage"),
      confirmLabel: t("settingsPages.mcp.dialog.remove"),
      destructive: true,
    });
    if (!confirmed) return;
    const saved = await onSave({
      mcpServers: servers.filter((server) => server.name !== editing.name),
    });
    if (saved) onClose();
  }, [editing, onClose, onSave, servers, t]);
  const handleRemovePress = useCallback(() => void handleRemove(), [handleRemove]);

  let host: string | null = null;
  if (draft.where === "online" && "server" in result && result.server.transport.type !== "stdio") {
    host = new URL(result.server.transport.url).host;
  }

  const saveLabel = editing
    ? t("connections.dialog.save")
    : t("settingsPages.mcp.dialog.addNamed", {
        name: draft.name.trim() || t("settingsPages.mcp.dialog.server"),
      });
  const cannotSave = saving || draft.roles.length === 0;
  const footer = useMemo(
    () => (
      <View style={styles.actions}>
        {editing ? (
          <Button variant="outline" onPress={handleRemovePress} testID="mcp-dialog-remove">
            {t("settingsPages.mcp.dialog.remove")}
          </Button>
        ) : null}
        <View style={styles.spacer} />
        <Button variant="secondary" onPress={onClose}>
          {t("connections.dialog.cancel")}
        </Button>
        <Button
          variant="default"
          onPress={handleSavePress}
          disabled={cannotSave}
          testID="mcp-dialog-save"
        >
          {saveLabel}
        </Button>
      </View>
    ),
    [cannotSave, editing, handleRemovePress, handleSavePress, onClose, saveLabel, t],
  );

  return (
    <AdaptiveModalSheet
      header={header}
      visible
      onClose={onClose}
      desktopMaxWidth={640}
      footer={footer}
      contentStyle={styles.content}
      testID="mcp-server-dialog"
    >
      <View style={styles.form}>
        <Field label={t("settingsPages.mcp.dialog.name")}>
          <DialogInput
            initialValue={draft.name}
            onChangeText={setName}
            placeholder="github"
            mono
            testID="mcp-dialog-name"
          />
        </Field>
        <Field label={t("settingsPages.mcp.dialog.description")}>
          <DialogInput
            initialValue={draft.description}
            onChangeText={setDescription}
            placeholder={t("settingsPages.mcp.dialog.descriptionPlaceholder")}
            testID="mcp-dialog-description"
          />
        </Field>
        <Field label={t("settingsPages.mcp.dialog.where")}>
          <ChoiceGroup
            options={whereOptions}
            value={draft.where}
            onChange={setWhere}
            testID="mcp-dialog-where"
          />
        </Field>
        {draft.where === "local" ? (
          <>
            <Field
              label={t("settingsPages.mcp.dialog.command")}
              hint={t("settingsPages.mcp.dialog.commandHint")}
            >
              <DialogInput
                initialValue={draft.command}
                onChangeText={setCommand}
                placeholder="npx -y @modelcontextprotocol/server-github"
                mono
                testID="mcp-dialog-command"
              />
            </Field>
            <Field
              label={t("settingsPages.mcp.dialog.env")}
              hint={t("settingsPages.mcp.dialog.envHint")}
            >
              <DialogInput
                initialValue={draft.extra}
                onChangeText={setExtra}
                placeholder="GITHUB_TOKEN=..."
                mono
                multiline
                testID="mcp-dialog-env"
              />
            </Field>
          </>
        ) : (
          <>
            <Field label={t("settingsPages.mcp.dialog.address")}>
              <DialogInput
                initialValue={draft.url}
                onChangeText={setUrl}
                placeholder="https://"
                mono
                testID="mcp-dialog-url"
              />
            </Field>
            <Field
              label={t("settingsPages.mcp.dialog.headers")}
              hint={t("settingsPages.mcp.dialog.headersHint")}
            >
              <DialogInput
                initialValue={draft.extra}
                onChangeText={setExtra}
                placeholder="Authorization: Bearer ..."
                mono
                multiline
                testID="mcp-dialog-headers"
              />
            </Field>
          </>
        )}
        <Field label={t("settingsPages.mcp.dialog.roles")} tight>
          <View style={styles.roleList}>
            {MCP_SERVER_ROLES.map((role) => (
              <RoleCheck
                key={role}
                role={role}
                checked={draft.roles.includes(role)}
                onToggle={toggleRole}
              />
            ))}
          </View>
        </Field>
        {host ? (
          <View style={styles.note}>
            <ThemedShield size={17} strokeWidth={2} />
            <Text style={styles.noteText}>
              {t("connections.dialog.reachBefore")}
              <Text style={styles.noteHost} dataSet={CODE_SURFACE_DATASET}>
                {host}
              </Text>
              {t("settingsPages.mcp.dialog.reachAfter")}
            </Text>
          </View>
        ) : null}
        {attempted && problem ? <Text style={styles.error}>{problem}</Text> : null}
      </View>
    </AdaptiveModalSheet>
  );
}

function Field({
  label,
  hint,
  tight = false,
  children,
}: {
  label: string;
  hint?: string;
  tight?: boolean;
  children: ReactNode;
}) {
  return (
    <View style={styles.fieldRow}>
      <Text style={tight ? [styles.fieldLabel, styles.fieldLabelTight] : styles.fieldLabel}>
        {label}
      </Text>
      <View style={styles.fieldControl}>
        {children}
        {hint ? <Text style={styles.hint}>{hint}</Text> : null}
      </View>
    </View>
  );
}

function DialogInput({
  initialValue,
  onChangeText,
  placeholder,
  mono = false,
  multiline = false,
  testID,
}: {
  initialValue: string;
  onChangeText: (text: string) => void;
  placeholder: string;
  mono?: boolean;
  multiline?: boolean;
  testID: string;
}) {
  const [focused, setFocused] = useState(false);
  const handleFocus = useCallback(() => setFocused(true), []);
  const handleBlur = useCallback(() => setFocused(false), []);
  const style = useMemo(
    () => [
      styles.input,
      mono ? styles.inputMono : null,
      multiline ? styles.inputMultiline : null,
      focused ? styles.inputFocused : null,
    ],
    [focused, mono, multiline],
  );
  return (
    <AdaptiveTextInput
      initialValue={initialValue}
      onChangeText={onChangeText}
      onFocus={handleFocus}
      onBlur={handleBlur}
      placeholder={placeholder}
      autoCapitalize="none"
      autoCorrect={false}
      multiline={multiline}
      style={style}
      dataSet={mono ? CODE_SURFACE_DATASET : undefined}
      accessibilityLabel={placeholder}
      testID={testID}
    />
  );
}

function RoleCheck({
  role,
  checked,
  onToggle,
}: {
  role: McpServerRole;
  checked: boolean;
  onToggle: (role: McpServerRole) => void;
}) {
  const { t } = useTranslation();
  const handlePress = useCallback(() => onToggle(role), [onToggle, role]);
  const accessibilityState = useMemo(() => ({ checked }), [checked]);
  return (
    <PressHighlight
      onPress={handlePress}
      accessibilityRole="checkbox"
      accessibilityState={accessibilityState}
      style={styles.checkRow}
      testID={`mcp-dialog-role-${role}`}
    >
      <View style={checked ? styles.checkboxChecked : styles.checkbox}>
        {checked ? <ThemedCheck size={13} strokeWidth={3} /> : null}
      </View>
      <Text style={styles.checkLabel}>{t(ROLE_LABELS[role])}</Text>
    </PressHighlight>
  );
}

const styles = StyleSheet.create((theme) => ({
  content: {
    paddingTop: 4,
    paddingBottom: 22,
  },
  form: {
    gap: 16,
  },
  fieldRow: {
    flexDirection: { xs: "column", md: "row" },
    alignItems: { xs: "stretch", md: "flex-start" },
    gap: { xs: 6, md: 0 },
  },
  fieldLabel: {
    width: { xs: undefined, md: 120 },
    paddingTop: { xs: 0, md: 8 },
    color: theme.colors.foregroundSecondary,
    fontSize: 13 * theme.textScale,
  },
  fieldLabelTight: {
    paddingTop: { xs: 0, md: 6 },
  },
  fieldControl: {
    flex: 1,
    minWidth: 0,
    gap: 6,
  },
  input: {
    minHeight: 32,
    backgroundColor: theme.colors.surfaceField,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: theme.colors.border,
    paddingHorizontal: 10,
    paddingVertical: 6,
    color: theme.colors.foreground,
    fontSize: 13.5 * theme.textScale,
    outlineWidth: 0,
  },
  inputMono: {
    fontSize: 12.5 * theme.textScale,
    fontFamily: theme.fontFamily.mono,
  },
  inputMultiline: {
    minHeight: 64,
    textAlignVertical: "top",
  },
  inputFocused: {
    borderBottomWidth: 2,
    borderBottomColor: theme.colors.accent,
  },
  hint: {
    color: theme.colors.foregroundMuted,
    fontSize: 12 * theme.textScale,
  },
  roleList: {
    gap: 0,
  },
  checkRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    height: 30,
  },
  checkbox: {
    width: 18,
    height: 18,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: theme.colors.foregroundMuted,
  },
  checkboxChecked: {
    width: 18,
    height: 18,
    borderRadius: 4,
    backgroundColor: theme.colors.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  checkLabel: {
    color: theme.colors.foreground,
    fontSize: 13 * theme.textScale,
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
    backgroundColor: theme.colors.surfaceCard,
  },
  noteText: {
    flex: 1,
    minWidth: 0,
    color: theme.colors.foregroundSecondary,
    fontSize: 12.5 * theme.textScale,
    lineHeight: 18.75,
  },
  noteHost: {
    color: theme.colors.foreground,
    fontFamily: theme.fontFamily.mono,
  },
  error: {
    color: theme.colors.statusDanger,
    fontSize: 12.5 * theme.textScale,
  },
  actions: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  spacer: {
    flex: 1,
  },
}));
