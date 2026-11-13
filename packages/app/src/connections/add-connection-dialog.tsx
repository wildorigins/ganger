import { CODE_SURFACE_DATASET } from "@/styles/code-surface";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { Check, Info } from "lucide-react-native";
import type { LocalModelRuntimePayload } from "@ganger/protocol/messages";
import {
  AdaptiveModalSheet,
  AdaptiveTextInput,
  type SheetHeader,
} from "@/components/adaptive-modal-sheet";
import { ProviderCatalogList } from "@/components/provider-catalog-list";
import { Button } from "@/components/ui/button";
import { PressHighlight } from "@/components/ui/press-highlight";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { SelectField } from "@/components/ui/select-field";
import { useToast } from "@/contexts/toast-api-context";
import {
  buildAcpProviderConfigPatch,
  type AcpProviderCatalogItem,
} from "@/hooks/use-acp-provider-catalog";
import { useDaemonConfig } from "@/hooks/use-daemon-config";
import { useProvidersSnapshot } from "@/hooks/use-providers-snapshot";
import { selectHostFeature } from "@/runtime/host-features";
import { useHostRuntimeClient } from "@/runtime/host-runtime";
import { useSessionStore } from "@/stores/session-store";
import { confirmDialog } from "@/utils/confirm-dialog";
import {
  API_SERVICE_PRESETS,
  buildConnectionPatch,
  connectionLabel,
  connectionProviderId,
  displayHost,
  initialServiceFor,
  type ApiConnection,
} from "./api-connections";

export type AddConnectionTab = "agent" | "api_key" | "local";

export type AddConnectionTarget =
  | { tab: "agent" }
  | { tab: "api_key"; service?: string; providerId?: string }
  | { tab: "local"; runtimeId?: string; providerId?: string };

const ThemedCheck = withUnistyles(Check, (theme) => ({ color: theme.colors.accentForeground }));
const ThemedInfo = withUnistyles(Info, (theme) => ({ color: theme.colors.foregroundMuted }));
const ThemedSuccessCheck = withUnistyles(Check, (theme) => ({
  color: theme.colors.statusDotSuccess,
}));

/** How many models show before "Search all". */
const SHORT_LIST = 3;
/** The most rows the full list renders at once; typing narrows it. */
const LONG_LIST = 150;

interface AddConnectionDialogProps {
  serverId: string;
  target: AddConnectionTarget;
  connections: ApiConnection[];
  runtimes: LocalModelRuntimePayload[];
  onClose: () => void;
}

export function AddConnectionDialog({
  serverId,
  target,
  connections,
  runtimes,
  onClose,
}: AddConnectionDialogProps) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<AddConnectionTab>(target.tab);
  const editing =
    "providerId" in target && target.providerId
      ? (connections.find((connection) => connection.providerId === target.providerId) ?? null)
      : null;

  const header = useMemo<SheetHeader>(
    () => ({
      title: editing ? editing.label : t("connections.dialog.title"),
    }),
    [editing, t],
  );
  const tabOptions = useMemo(
    () => [
      { value: "agent" as const, label: t("connections.dialog.tabs.agent") },
      { value: "api_key" as const, label: t("connections.dialog.tabs.apiKey") },
      { value: "local" as const, label: t("connections.dialog.tabs.local") },
    ],
    [t],
  );

  let body: ReactNode;
  if (tab === "agent") {
    body = <AgentTab serverId={serverId} onDone={onClose} />;
  } else if (tab === "api_key") {
    body = (
      <ApiKeyTab
        serverId={serverId}
        editing={editing}
        initialService={target.tab === "api_key" ? target.service : undefined}
        onDone={onClose}
      />
    );
  } else {
    body = (
      <LocalTab
        serverId={serverId}
        connections={connections}
        runtimes={runtimes}
        editing={editing}
        initialRuntimeId={target.tab === "local" ? target.runtimeId : undefined}
        onDone={onClose}
      />
    );
  }

  return (
    <AdaptiveModalSheet
      header={header}
      visible
      onClose={onClose}
      desktopMaxWidth={640}
      testID="add-connection-dialog"
    >
      <View style={styles.body}>
        {editing ? null : (
          <SegmentedControl
            options={tabOptions}
            value={tab}
            onValueChange={setTab}
            fill
            testID="add-connection-tabs"
          />
        )}
        {body}
      </View>
    </AdaptiveModalSheet>
  );
}

function AgentTab({ serverId, onDone }: { serverId: string; onDone: () => void }) {
  const toast = useToast();
  const { patchConfig } = useDaemonConfig(serverId);
  const { refresh } = useProvidersSnapshot(serverId);
  const [installing, setInstalling] = useState<string | null>(null);

  const handleInstall = useCallback(
    async (entry: AcpProviderCatalogItem) => {
      if (installing) return;
      setInstalling(entry.id);
      try {
        await patchConfig(
          buildAcpProviderConfigPatch(entry, (feature) =>
            selectHostFeature(useSessionStore.getState(), serverId, feature),
          ),
        );
        await refresh([entry.id]);
        onDone();
      } catch (error) {
        toast.error(error instanceof Error ? error.message : String(error));
      } finally {
        setInstalling(null);
      }
    },
    [installing, onDone, patchConfig, refresh, serverId, toast],
  );

  return (
    <ProviderCatalogList
      serverId={serverId}
      installingProviderId={installing}
      onInstall={handleInstall}
    />
  );
}

interface ModelPickerState {
  available: string[];
  selected: string[];
}

function useModelPicker(initial: ModelPickerState) {
  const [state, setState] = useState(initial);
  const toggle = useCallback((model: string) => {
    setState((current) => ({
      ...current,
      selected: current.selected.includes(model)
        ? current.selected.filter((id) => id !== model)
        : [...current.selected, model],
    }));
  }, []);
  const setAvailable = useCallback((available: string[]) => {
    setState((current) => ({
      available,
      selected: current.selected.filter((id) => available.includes(id)),
    }));
  }, []);
  return { ...state, toggle, setAvailable };
}

function useApiKeyForm({
  serverId,
  editing,
  initialService,
  onDone,
}: {
  serverId: string;
  editing: ApiConnection | null;
  initialService: string | undefined;
  onDone: () => void;
}) {
  const client = useHostRuntimeClient(serverId);
  const { config, patchConfig } = useDaemonConfig(serverId);
  const { refresh } = useProvidersSnapshot(serverId);
  const [initial] = useState(() => initialServiceFor(editing, initialService));
  const [serviceId, setServiceId] = useState(initial.serviceId);
  const [baseUrl, setBaseUrl] = useState(initial.baseUrl);
  const [apiKey, setApiKey] = useState("");
  const [testing, setTesting] = useState(false);
  const [tested, setTested] = useState(false);
  const [testError, setTestError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const picker = useModelPicker(initial.models);
  const label = connectionLabel(editing, serviceId, baseUrl);
  const host = displayHost(baseUrl);
  const keepsSavedKey = editing !== null && editing.hasKey && apiKey.trim().length === 0;
  const serviceOptions = useMemo(
    () =>
      API_SERVICE_PRESETS.map((candidate) => ({
        id: candidate.id,
        value: candidate.id,
        label: candidate.label,
      })),
    [],
  );
  const serviceDisplay = useMemo(
    () => ({
      label:
        API_SERVICE_PRESETS.find((candidate) => candidate.id === serviceId)?.label ?? serviceId,
    }),
    [serviceId],
  );

  const handleService = useCallback((next: string) => {
    setServiceId(next);
    const nextPreset = API_SERVICE_PRESETS.find((candidate) => candidate.id === next);
    if (nextPreset?.baseUrl) setBaseUrl(nextPreset.baseUrl);
    setTested(false);
  }, []);

  const handleTest = useCallback(async () => {
    if (!client) return;
    setTesting(true);
    setTestError(null);
    try {
      const result = await client.listOpenAiCompatibleModels({
        baseUrl: baseUrl.trim(),
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        ...(keepsSavedKey && editing ? { providerId: editing.providerId } : {}),
      });
      if (result.error) {
        setTestError(result.error);
        setTested(false);
      } else {
        picker.setAvailable(result.models);
        setTested(true);
      }
    } catch (error) {
      setTestError(error instanceof Error ? error.message : String(error));
    } finally {
      setTesting(false);
    }
  }, [apiKey, baseUrl, client, editing, keepsSavedKey, picker]);
  const handleTestPress = useCallback(() => void handleTest(), [handleTest]);

  const handleSave = useCallback(async () => {
    setSaving(true);
    setSaveError(null);
    try {
      const providerId =
        editing?.providerId ?? connectionProviderId(label, Object.keys(config?.providers ?? {}));
      await patchConfig(
        buildConnectionPatch({
          providerId,
          kind: "api_key",
          label,
          baseUrl,
          apiKey: keepsSavedKey ? null : apiKey,
          models: picker.selected,
        }),
      );
      await refresh([providerId]);
      onDone();
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  }, [
    apiKey,
    baseUrl,
    config?.providers,
    editing,
    keepsSavedKey,
    label,
    onDone,
    patchConfig,
    picker.selected,
    refresh,
  ]);
  const handleSavePress = useCallback(() => void handleSave(), [handleSave]);

  return {
    serviceId,
    serviceOptions,
    serviceDisplay,
    handleService,
    baseUrl,
    setBaseUrl,
    setApiKey,
    picker,
    label,
    host,
    tested,
    testing,
    testError,
    saveError,
    handleTestPress,
    handleSavePress,
    secretStorage: (config as { secretStorage?: string } | null)?.secretStorage ?? "config",
    canTest: baseUrl.trim().length > 0 && (apiKey.trim().length > 0 || keepsSavedKey),
    canSave: picker.selected.length > 0 && !saving && (tested || Boolean(editing)),
  };
}

function ApiKeyTab({
  serverId,
  editing,
  initialService,
  onDone,
}: {
  serverId: string;
  editing: ApiConnection | null;
  initialService: string | undefined;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const form = useApiKeyForm({ serverId, editing, initialService, onDone });
  const testLabel = form.tested ? "connections.dialog.testAgain" : "connections.dialog.test";

  return (
    <View style={styles.form}>
      <FieldRow label={t("connections.dialog.service")}>
        <SelectField
          label={t("connections.dialog.service")}
          value={form.serviceId}
          selectedDisplay={form.serviceDisplay}
          options={form.serviceOptions}
          onChange={form.handleService}
          placeholder={t("connections.dialog.service")}
          emptyText={t("connections.dialog.service")}
          field={false}
          triggerTestID="add-connection-service"
        />
      </FieldRow>
      <FieldRow label={t("connections.dialog.address")}>
        <AdaptiveTextInput
          initialValue={form.baseUrl}
          resetKey={form.serviceId}
          onChangeText={form.setBaseUrl}
          placeholder="https://"
          autoCapitalize="none"
          autoCorrect={false}
          style={styles.input}
          dataSet={CODE_SURFACE_DATASET}
          accessibilityLabel={t("connections.dialog.address")}
          testID="add-connection-address"
        />
      </FieldRow>
      <FieldRow label={t("connections.dialog.key")}>
        <AdaptiveTextInput
          initialValue=""
          onChangeText={form.setApiKey}
          placeholder={editing?.hasKey ? t("connections.dialog.keyKept") : ""}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
          style={styles.input}
          dataSet={CODE_SURFACE_DATASET}
          accessibilityLabel={t("connections.dialog.key")}
          testID="add-connection-key"
        />
        <Text style={styles.hint}>
          {form.secretStorage === "keyring"
            ? t("connections.dialog.keyStored")
            : t("connections.dialog.keyStoredInConfig")}
        </Text>
      </FieldRow>
      <FieldRow label={t("connections.dialog.models")}>
        <ModelChecklist
          picker={form.picker}
          status={
            form.tested
              ? t("connections.dialog.found", { count: form.picker.available.length })
              : null
          }
          error={form.testError}
          emptyText={t("connections.dialog.testFirst")}
        />
      </FieldRow>
      {form.host ? <InfoNote text={t("connections.dialog.sendsTo", { host: form.host })} /> : null}
      {form.saveError ? <Text style={styles.error}>{form.saveError}</Text> : null}
      <DialogActions
        serverId={serverId}
        editing={editing}
        onDone={onDone}
        secondaryLabel={form.testing ? t("connections.dialog.testing") : t(testLabel)}
        secondaryDisabled={!form.canTest || form.testing}
        onSecondary={form.handleTestPress}
        primaryLabel={
          editing
            ? t("connections.dialog.save")
            : t("connections.dialog.addNamed", { name: form.label })
        }
        primaryDisabled={!form.canSave}
        onPrimary={form.handleSavePress}
      />
    </View>
  );
}

function LocalTab({
  serverId,
  connections,
  runtimes,
  editing,
  initialRuntimeId,
  onDone,
}: {
  serverId: string;
  connections: ApiConnection[];
  runtimes: LocalModelRuntimePayload[];
  editing: ApiConnection | null;
  initialRuntimeId: string | undefined;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const { config, patchConfig } = useDaemonConfig(serverId);
  const { refresh } = useProvidersSnapshot(serverId);
  const running = useMemo(() => runtimes.filter((runtime) => runtime.running), [runtimes]);
  const [runtimeId, setRuntimeId] = useState(
    running.find((runtime) =>
      editing ? runtime.baseUrl === editing.baseUrl : runtime.id === initialRuntimeId,
    )?.id ??
      running[0]?.id ??
      "",
  );
  const runtime = running.find((candidate) => candidate.id === runtimeId) ?? null;
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const picker = useModelPicker({
    available: runtime?.models ?? editing?.models ?? [],
    selected: editing?.models ?? [],
  });
  const runtimeOptions = useMemo(
    () => running.map((candidate) => ({ value: candidate.id, label: candidate.label })),
    [running],
  );
  const { setAvailable } = picker;
  const handleRuntime = useCallback(
    (next: string) => {
      setRuntimeId(next);
      setAvailable(running.find((candidate) => candidate.id === next)?.models ?? []);
    },
    [running, setAvailable],
  );

  const handleSave = useCallback(async () => {
    if (!runtime) return;
    setSaving(true);
    setSaveError(null);
    try {
      const existing = connections.find((connection) => connection.baseUrl === runtime.baseUrl);
      const providerId =
        editing?.providerId ??
        existing?.providerId ??
        connectionProviderId(runtime.label, Object.keys(config?.providers ?? {}));
      await patchConfig(
        buildConnectionPatch({
          providerId,
          kind: "local",
          label: runtime.label,
          baseUrl: runtime.baseUrl,
          apiKey: null,
          models: picker.selected,
        }),
      );
      await refresh([providerId]);
      onDone();
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  }, [
    config?.providers,
    connections,
    editing,
    onDone,
    patchConfig,
    picker.selected,
    refresh,
    runtime,
  ]);
  const handleSavePress = useCallback(() => void handleSave(), [handleSave]);
  const primaryLabel = editing
    ? t("connections.dialog.save")
    : t("connections.dialog.addNamed", { name: runtime?.label ?? "" });

  if (running.length === 0) {
    return (
      <View style={styles.form}>
        <Text style={styles.hint}>{t("connections.dialog.noLocal")}</Text>
        <DialogActions serverId={serverId} editing={editing} onDone={onDone} />
      </View>
    );
  }

  return (
    <View style={styles.form}>
      <FieldRow label={t("connections.dialog.server")}>
        <SegmentedControl
          options={runtimeOptions}
          value={runtimeId}
          onValueChange={handleRuntime}
        />
      </FieldRow>
      <FieldRow label={t("connections.dialog.models")}>
        <ModelChecklist
          picker={picker}
          status={t("connections.dialog.foundLocal", { count: picker.available.length })}
          error={null}
          emptyText={t("connections.dialog.noLocalModels")}
        />
      </FieldRow>
      <InfoNote text={t("connections.dialog.staysLocal")} />
      {saveError ? <Text style={styles.error}>{saveError}</Text> : null}
      <DialogActions
        serverId={serverId}
        editing={editing}
        onDone={onDone}
        primaryLabel={primaryLabel}
        primaryDisabled={picker.selected.length === 0 || saving}
        onPrimary={handleSavePress}
      />
    </View>
  );
}

function FieldRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={styles.fieldRow}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <View style={styles.fieldControl}>{children}</View>
    </View>
  );
}

function ModelChecklist({
  picker,
  status,
  error,
  emptyText,
}: {
  picker: ReturnType<typeof useModelPicker>;
  status: string | null;
  error: string | null;
  emptyText: string;
}) {
  const { t } = useTranslation();
  const [showAll, setShowAll] = useState(false);
  const [filter, setFilter] = useState("");
  const handleShowAll = useCallback(() => setShowAll(true), []);
  const visible = useMemo(() => {
    if (!showAll) {
      const picked = picker.available.filter((id) => picker.selected.includes(id));
      const rest = picker.available.filter((id) => !picker.selected.includes(id));
      return [...picked, ...rest].slice(0, Math.max(SHORT_LIST, picked.length));
    }
    const needle = filter.trim().toLowerCase();
    return picker.available
      .filter((id) => !needle || id.toLowerCase().includes(needle))
      .slice(0, LONG_LIST);
  }, [filter, picker.available, picker.selected, showAll]);

  if (error) return <Text style={styles.error}>{error}</Text>;
  if (picker.available.length === 0) return <Text style={styles.hint}>{emptyText}</Text>;

  return (
    <View style={styles.checklist}>
      {status ? (
        <View style={styles.statusRow}>
          <ThemedSuccessCheck size={14} strokeWidth={2.5} />
          <Text style={styles.success}>{status}</Text>
        </View>
      ) : null}
      {showAll ? (
        <AdaptiveTextInput
          initialValue=""
          onChangeText={setFilter}
          placeholder={t("connections.dialog.searchModels")}
          autoCapitalize="none"
          autoCorrect={false}
          style={styles.input}
          dataSet={CODE_SURFACE_DATASET}
          accessibilityLabel={t("connections.dialog.searchModels")}
        />
      ) : null}
      {visible.map((model) => (
        <ModelCheckRow
          key={model}
          model={model}
          checked={picker.selected.includes(model)}
          onToggle={picker.toggle}
        />
      ))}
      {!showAll && picker.available.length > visible.length ? (
        <Button variant="ghost" size="sm" onPress={handleShowAll} style={styles.searchAll}>
          {t("connections.dialog.searchAll", { count: picker.available.length })}
        </Button>
      ) : null}
    </View>
  );
}

function ModelCheckRow({
  model,
  checked,
  onToggle,
}: {
  model: string;
  checked: boolean;
  onToggle: (model: string) => void;
}) {
  const handlePress = useCallback(() => onToggle(model), [model, onToggle]);
  const accessibilityState = useMemo(() => ({ checked }), [checked]);
  return (
    <PressHighlight
      style={styles.checkRow}
      onPress={handlePress}
      accessibilityRole="checkbox"
      accessibilityState={accessibilityState}
    >
      <View style={checked ? styles.checkboxChecked : styles.checkbox}>
        {checked ? <ThemedCheck size={13} strokeWidth={3} /> : null}
      </View>
      <Text style={styles.modelId} dataSet={CODE_SURFACE_DATASET} numberOfLines={1}>
        {model}
      </Text>
    </PressHighlight>
  );
}

function InfoNote({ text }: { text: string }) {
  return (
    <View style={styles.note}>
      <ThemedInfo size={16} strokeWidth={2} />
      <Text style={styles.noteText}>{text}</Text>
    </View>
  );
}

function DialogActions({
  serverId,
  editing,
  onDone,
  secondaryLabel,
  secondaryDisabled,
  onSecondary,
  primaryLabel,
  primaryDisabled,
  onPrimary,
}: {
  serverId: string;
  editing: ApiConnection | null;
  onDone: () => void;
  secondaryLabel?: string;
  secondaryDisabled?: boolean;
  onSecondary?: () => void;
  primaryLabel?: string;
  primaryDisabled?: boolean;
  onPrimary?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <View style={styles.actions}>
      {editing ? (
        <RemoveConnectionButton serverId={serverId} connection={editing} onRemoved={onDone} />
      ) : null}
      <View style={styles.actionsSpacer} />
      <Button variant="secondary" onPress={onDone}>
        {t("connections.dialog.cancel")}
      </Button>
      {secondaryLabel && onSecondary ? (
        <Button variant="secondary" onPress={onSecondary} disabled={secondaryDisabled}>
          {secondaryLabel}
        </Button>
      ) : null}
      {primaryLabel && onPrimary ? (
        <Button
          variant="default"
          onPress={onPrimary}
          disabled={primaryDisabled}
          testID="add-connection-save"
        >
          {primaryLabel}
        </Button>
      ) : null}
    </View>
  );
}

function RemoveConnectionButton({
  serverId,
  connection,
  onRemoved,
}: {
  serverId: string;
  connection: ApiConnection;
  onRemoved: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const { patchConfig } = useDaemonConfig(serverId);
  const handleRemove = useCallback(async () => {
    const confirmed = await confirmDialog({
      title: t("connections.dialog.removeTitle", { name: connection.label }),
      message: t("connections.dialog.removeMessage"),
      confirmLabel: t("connections.dialog.remove"),
      destructive: true,
    });
    if (!confirmed) return;
    try {
      await patchConfig({ removeProviders: [connection.providerId] });
      onRemoved();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  }, [connection.label, connection.providerId, onRemoved, patchConfig, t, toast]);
  const handlePress = useCallback(() => void handleRemove(), [handleRemove]);
  return (
    <Button variant="outline" onPress={handlePress}>
      {t("connections.dialog.remove")}
    </Button>
  );
}

const styles = StyleSheet.create((theme) => ({
  body: {
    gap: theme.spacing[4],
  },
  form: {
    gap: theme.spacing[4],
  },
  fieldRow: {
    flexDirection: { xs: "column", md: "row" },
    alignItems: { xs: "stretch", md: "flex-start" },
    gap: theme.spacing[2],
  },
  fieldLabel: {
    width: { xs: undefined, md: 112 },
    paddingTop: { xs: 0, md: theme.spacing[2] },
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
  },
  fieldControl: {
    flex: 1,
    minWidth: 0,
    gap: theme.spacing[2],
  },
  input: {
    backgroundColor: theme.colors.surface2,
    borderRadius: theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: theme.colors.border,
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[2],
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
    fontFamily: theme.fontFamily.mono,
  },
  hint: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  error: {
    color: theme.colors.statusDanger,
    fontSize: theme.fontSize.sm,
  },
  success: {
    color: theme.colors.statusDotSuccess,
    fontSize: theme.fontSize.sm,
  },
  statusRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingTop: theme.spacing[2],
  },
  checklist: {
    gap: theme.spacing[1],
  },
  checkRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingVertical: theme.spacing[1],
  },
  checkbox: {
    width: 18,
    height: 18,
    borderRadius: theme.borderRadius.base,
    borderWidth: 1.5,
    borderColor: theme.colors.foregroundMuted,
  },
  checkboxChecked: {
    width: 18,
    height: 18,
    borderRadius: theme.borderRadius.base,
    backgroundColor: theme.colors.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  modelId: {
    flex: 1,
    color: theme.colors.foreground,
    fontSize: theme.fontSize.sm,
    fontFamily: theme.fontFamily.mono,
  },
  searchAll: {
    alignSelf: "flex-start",
  },
  note: {
    flexDirection: "row",
    gap: theme.spacing[3],
    padding: theme.spacing[4],
    borderRadius: theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  noteText: {
    flex: 1,
    color: theme.colors.foreground,
    fontSize: theme.fontSize.sm,
    lineHeight: 19,
  },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: theme.spacing[2],
    paddingTop: theme.spacing[2],
  },
  actionsSpacer: {
    flex: 1,
  },
}));
