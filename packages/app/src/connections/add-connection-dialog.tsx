import { CODE_SURFACE_DATASET } from "@/styles/code-surface";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { Check, CircleHelp, Shield } from "lucide-react-native";
import type { LocalModelRuntimePayload } from "@ganger/protocol/messages";
import {
  AdaptiveModalSheet,
  AdaptiveTextInput,
  type SheetHeader,
} from "@/components/adaptive-modal-sheet";
import { ProviderCatalogList } from "@/components/provider-catalog-list";
import { Button } from "@/components/ui/button";
import { PressHighlight } from "@/components/ui/press-highlight";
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
import { ChoiceGroup, SelectBox } from "./page-parts";

export type AddConnectionTab = "agent" | "api_key" | "local";

export type AddConnectionTarget =
  | { tab: "agent" }
  | { tab: "api_key"; service?: string; providerId?: string }
  | { tab: "local"; runtimeId?: string; providerId?: string };

const ThemedCheck = withUnistyles(Check, (theme) => ({ color: theme.colors.accentForeground }));
const ThemedShield = withUnistyles(Shield, (theme) => ({
  color: theme.colors.foregroundSecondary,
}));
const ThemedHelp = withUnistyles(CircleHelp, (theme) => ({ color: theme.colors.accent }));
const ThemedSuccessCheck = withUnistyles(Check, (theme) => ({
  color: theme.colors.statusDotSuccess,
}));

/** How many models show before "Search all". */
const SHORT_LIST = 3;
/** The most rows the full list renders at once; typing narrows it. */
const LONG_LIST = 150;

/**
 * Where a tab puts its buttons. The dialog draws them in its footer; only the footer redraws
 * when they change, so a tab can hand over new buttons on every render.
 */
interface FooterSlot {
  get: () => ReactNode;
  set: (footer: ReactNode) => void;
  subscribe: (listener: () => void) => () => void;
}

function createFooterSlot(): FooterSlot {
  let footer: ReactNode = null;
  const listeners = new Set<() => void>();
  return {
    get: () => footer,
    set: (next) => {
      footer = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

function FooterOutlet({ slot }: { slot: FooterSlot }) {
  return <>{useSyncExternalStore(slot.subscribe, slot.get, slot.get)}</>;
}

type SetFooter = FooterSlot;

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
  const [setFooter] = useState(createFooterSlot);
  const footer = useMemo(() => <FooterOutlet slot={setFooter} />, [setFooter]);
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
    body = <AgentTab serverId={serverId} onDone={onClose} setFooter={setFooter} />;
  } else if (tab === "api_key") {
    body = (
      <ApiKeyTab
        serverId={serverId}
        editing={editing}
        initialService={target.tab === "api_key" ? target.service : undefined}
        onDone={onClose}
        setFooter={setFooter}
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
        setFooter={setFooter}
      />
    );
  }

  return (
    <AdaptiveModalSheet
      header={header}
      visible
      onClose={onClose}
      desktopMaxWidth={640}
      footer={footer}
      contentStyle={styles.content}
      testID="add-connection-dialog"
    >
      <View style={styles.body}>
        {editing ? null : (
          <ChoiceGroup
            options={tabOptions}
            value={tab}
            onChange={setTab}
            size="md"
            testID="add-connection-tabs"
          />
        )}
        {body}
      </View>
    </AdaptiveModalSheet>
  );
}

function AgentTab({
  serverId,
  onDone,
  setFooter,
}: {
  serverId: string;
  onDone: () => void;
  setFooter: SetFooter;
}) {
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

  useFooter(setFooter, <DialogActions serverId={serverId} editing={null} onDone={onDone} />);

  return (
    <ProviderCatalogList
      serverId={serverId}
      installingProviderId={installing}
      onInstall={handleInstall}
    />
  );
}

/** Puts a tab's buttons in the dialog's footer while the tab shows. */
function useFooter(slot: FooterSlot, footer: ReactNode) {
  useEffect(() => {
    slot.set(footer);
  }, [footer, slot]);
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
        value: candidate.id,
        label: candidate.label,
      })),
    [],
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
  setFooter,
}: {
  serverId: string;
  editing: ApiConnection | null;
  initialService: string | undefined;
  onDone: () => void;
  setFooter: SetFooter;
}) {
  const { t } = useTranslation();
  const form = useApiKeyForm({ serverId, editing, initialService, onDone });
  const [showServices, setShowServices] = useState(false);
  const toggleServices = useCallback(() => setShowServices((shown) => !shown), []);
  const testLabel = form.tested ? "connections.dialog.testAgain" : "connections.dialog.test";

  const footer = useMemo(
    () => (
      <DialogActions
        serverId={serverId}
        editing={editing}
        onDone={onDone}
        helpLabel={t("connections.dialog.whichServices")}
        onHelp={toggleServices}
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
    ),
    [editing, form, onDone, serverId, t, testLabel, toggleServices],
  );
  useFooter(setFooter, footer);

  return (
    <View style={styles.form}>
      {showServices ? (
        <Text style={styles.servicesNote}>{t("connections.dialog.servicesNote")}</Text>
      ) : null}
      <FieldRow label={t("connections.dialog.service")}>
        <SelectBox
          value={form.serviceId}
          options={form.serviceOptions}
          onChange={form.handleService}
          size="field"
          title={t("connections.dialog.service")}
          testID="add-connection-service"
        />
      </FieldRow>
      <FieldRow label={t("connections.dialog.address")}>
        <FieldInput
          initialValue={form.baseUrl}
          resetKey={form.serviceId}
          onChangeText={form.setBaseUrl}
          placeholder="https://"
          accessibilityLabel={t("connections.dialog.address")}
          testID="add-connection-address"
        />
      </FieldRow>
      <FieldRow label={t("connections.dialog.key")}>
        <FieldInput
          initialValue=""
          onChangeText={form.setApiKey}
          placeholder={editing?.hasKey ? t("connections.dialog.keyKept") : ""}
          secureTextEntry
          accessibilityLabel={t("connections.dialog.key")}
          testID="add-connection-key"
        />
        <Text style={styles.hint}>
          {form.secretStorage === "keyring"
            ? t("connections.dialog.keyStored")
            : t("connections.dialog.keyStoredInConfig")}
        </Text>
      </FieldRow>
      <FieldRow label={t("connections.dialog.models")} tight>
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
      {form.host ? <ReachNote host={form.host} /> : null}
      {form.saveError ? <Text style={styles.error}>{form.saveError}</Text> : null}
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
  setFooter,
}: {
  serverId: string;
  connections: ApiConnection[];
  runtimes: LocalModelRuntimePayload[];
  editing: ApiConnection | null;
  initialRuntimeId: string | undefined;
  onDone: () => void;
  setFooter: SetFooter;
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
  const hasRunning = running.length > 0;

  const footer = useMemo(
    () => (
      <DialogActions
        serverId={serverId}
        editing={editing}
        onDone={onDone}
        primaryLabel={hasRunning ? primaryLabel : undefined}
        primaryDisabled={picker.selected.length === 0 || saving}
        onPrimary={hasRunning ? handleSavePress : undefined}
      />
    ),
    [
      editing,
      handleSavePress,
      hasRunning,
      onDone,
      picker.selected.length,
      primaryLabel,
      saving,
      serverId,
    ],
  );
  useFooter(setFooter, footer);

  if (!hasRunning) {
    return (
      <View style={styles.form}>
        <Text style={styles.hint}>{t("connections.dialog.noLocal")}</Text>
      </View>
    );
  }

  return (
    <View style={styles.form}>
      <FieldRow label={t("connections.dialog.server")}>
        <ChoiceGroup options={runtimeOptions} value={runtimeId} onChange={handleRuntime} />
      </FieldRow>
      <FieldRow label={t("connections.dialog.models")} tight>
        <ModelChecklist
          picker={picker}
          status={t("connections.dialog.foundLocal", { count: picker.available.length })}
          error={null}
          emptyText={t("connections.dialog.noLocalModels")}
        />
      </FieldRow>
      <InfoNote>
        <Text style={styles.noteText}>{t("connections.dialog.staysLocal")}</Text>
      </InfoNote>
      {saveError ? <Text style={styles.error}>{saveError}</Text> : null}
    </View>
  );
}

/** A one-line field in code type; focus shows as the accent line along its bottom edge. */
function FieldInput({
  initialValue,
  resetKey,
  onChangeText,
  placeholder,
  secureTextEntry,
  accessibilityLabel,
  testID,
}: {
  initialValue: string;
  resetKey?: string;
  onChangeText: (text: string) => void;
  placeholder: string;
  secureTextEntry?: boolean;
  accessibilityLabel: string;
  testID: string;
}) {
  const [focused, setFocused] = useState(false);
  const handleFocus = useCallback(() => setFocused(true), []);
  const handleBlur = useCallback(() => setFocused(false), []);
  return (
    <AdaptiveTextInput
      initialValue={initialValue}
      resetKey={resetKey}
      onChangeText={onChangeText}
      onFocus={handleFocus}
      onBlur={handleBlur}
      placeholder={placeholder}
      autoCapitalize="none"
      autoCorrect={false}
      secureTextEntry={secureTextEntry}
      style={focused ? [styles.input, styles.inputFocused] : styles.input}
      dataSet={CODE_SURFACE_DATASET}
      accessibilityLabel={accessibilityLabel}
      testID={testID}
    />
  );
}

function FieldRow({
  label,
  tight = false,
  children,
}: {
  label: string;
  /** Lines its label up with a first line of text rather than with a field. */
  tight?: boolean;
  children: ReactNode;
}) {
  return (
    <View style={styles.fieldRow}>
      <Text style={tight ? [styles.fieldLabel, styles.fieldLabelTight] : styles.fieldLabel}>
        {label}
      </Text>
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

  if (error) return <Text style={[styles.error, styles.statusRow]}>{error}</Text>;
  if (picker.available.length === 0) {
    return <Text style={[styles.hint, styles.statusRow]}>{emptyText}</Text>;
  }

  return (
    <View>
      {status ? (
        <View style={styles.statusRow}>
          <ThemedSuccessCheck size={14} strokeWidth={2.5} />
          <Text style={styles.success} numberOfLines={1}>
            {status}
          </Text>
        </View>
      ) : null}
      {showAll ? (
        <View style={styles.search}>
          <FieldInput
            initialValue=""
            onChangeText={setFilter}
            placeholder={t("connections.dialog.searchModels")}
            accessibilityLabel={t("connections.dialog.searchModels")}
            testID="add-connection-search-models"
          />
        </View>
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
        <PressHighlight onPress={handleShowAll} accessibilityRole="link" style={styles.searchAll}>
          <Text style={styles.link}>
            {t("connections.dialog.searchAll", { count: picker.available.length })}
          </Text>
        </PressHighlight>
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

function InfoNote({ children }: { children: ReactNode }) {
  return (
    <View style={styles.note}>
      <ThemedShield size={17} strokeWidth={2} />
      <View style={styles.noteBody}>{children}</View>
    </View>
  );
}

/** "Adding this lets agents reach openrouter.ai. It goes on your Network list, ..." */
function ReachNote({ host }: { host: string }) {
  const { t } = useTranslation();
  return (
    <InfoNote>
      <Text style={styles.noteText}>
        {t("connections.dialog.reachBefore")}
        <Text style={styles.noteHost} dataSet={CODE_SURFACE_DATASET}>
          {host}
        </Text>
        {t("connections.dialog.reachAfter")}
      </Text>
    </InfoNote>
  );
}

function HelpLink({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <PressHighlight onPress={onPress} accessibilityRole="button" style={styles.helpLink}>
      <ThemedHelp size={15} strokeWidth={2} />
      <Text style={styles.helpLabel} numberOfLines={1}>
        {label}
      </Text>
    </PressHighlight>
  );
}

function DialogActions({
  serverId,
  editing,
  onDone,
  helpLabel,
  onHelp,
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
  helpLabel?: string;
  onHelp?: () => void;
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
      {!editing && helpLabel && onHelp ? <HelpLink label={helpLabel} onPress={onHelp} /> : null}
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
  // The board's dialog sits its first control 4 px under the title.
  content: {
    paddingTop: 4,
    paddingBottom: 22,
  },
  body: {
    gap: 16,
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
    height: 32,
    backgroundColor: theme.colors.surfaceField,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: theme.colors.border,
    paddingHorizontal: 10,
    color: theme.colors.foreground,
    fontSize: 12.5 * theme.textScale,
    fontFamily: theme.fontFamily.mono,
    outlineWidth: 0,
  },
  inputFocused: {
    borderBottomWidth: 2,
    borderBottomColor: theme.colors.accent,
  },
  search: {
    marginBottom: 4,
  },
  hint: {
    color: theme.colors.foregroundMuted,
    fontSize: 12 * theme.textScale,
  },
  servicesNote: {
    color: theme.colors.foregroundSecondary,
    fontSize: 12.5 * theme.textScale,
    lineHeight: 19,
  },
  error: {
    color: theme.colors.statusDanger,
    fontSize: 12.5 * theme.textScale,
  },
  success: {
    flexShrink: 1,
    color: theme.colors.statusDotSuccess,
    fontSize: 12.5 * theme.textScale,
  },
  statusRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    minHeight: 30,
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
  modelId: {
    flex: 1,
    color: theme.colors.foreground,
    fontSize: 12.5 * theme.textScale,
    fontFamily: theme.fontFamily.mono,
  },
  searchAll: {
    alignSelf: "flex-start",
    paddingTop: 4,
  },
  link: {
    color: theme.colors.accent,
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
    backgroundColor: theme.colors.surfaceCard,
  },
  noteBody: {
    flex: 1,
    minWidth: 0,
  },
  noteText: {
    color: theme.colors.foregroundSecondary,
    fontSize: 12.5 * theme.textScale,
    lineHeight: 19,
  },
  noteHost: {
    color: theme.colors.foreground,
    fontFamily: theme.fontFamily.mono,
  },
  helpLink: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexShrink: 1,
    minWidth: 0,
  },
  helpLabel: {
    color: theme.colors.accent,
    fontSize: 13 * theme.textScale,
  },
  actions: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  actionsSpacer: {
    flex: 1,
  },
}));
