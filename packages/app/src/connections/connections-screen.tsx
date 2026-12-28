import { useCallback, useMemo, useState } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { Plus } from "lucide-react-native";
import type { ProviderSnapshotEntry } from "@ganger/protocol/agent-types";
import type { LocalModelRuntimePayload } from "@ganger/protocol/messages";
import { useIsCompactFormFactor } from "@/constants/layout";
import { useDaemonConfig } from "@/hooks/use-daemon-config";
import { useProvidersSnapshot } from "@/hooks/use-providers-snapshot";
import { useProviderSettingsStore } from "@/stores/provider-settings-store";
import { formatPct } from "@/usage/format";
import { usedPercent } from "@/usage/model";
import { useUsageHostReports } from "@/usage/queries";
import type { UsageReportEntry } from "@/usage/types";
import { agentName } from "./agent-name";
import { listApiConnections, type ApiConnection } from "./api-connections";
import { AddConnectionDialog, type AddConnectionTarget } from "./add-connection-dialog";
import { ListRow, PageHeading, PageSection, type StatusTone } from "./page-parts";
import { QuickTasksPanel } from "./quick-tasks-panel";
import { useLocalModelRuntimes } from "./use-local-model-runtimes";
import { useAgentInstall, type AgentInstall } from "./use-agent-install";
import { useToast } from "@/contexts/toast-context";
import { useStartLocalRuntime } from "@/settings-pages/use-settings-pages";

type ProviderStatus = ProviderSnapshotEntry["status"];

export function ConnectionsScreen({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const isCompact = useIsCompactFormFactor();
  const { entries } = useProvidersSnapshot(serverId);
  const { config } = useDaemonConfig(serverId);
  const localRuntimes = useLocalModelRuntimes(serverId);
  const agentInstall = useAgentInstall(serverId);
  const usage = useUsageHostReports({ serverId });
  const [dialog, setDialog] = useState<AddConnectionTarget | null>(null);

  const connections = useMemo(() => listApiConnections(config), [config]);
  const connectionIds = useMemo(
    () => new Set(connections.map((connection) => connection.providerId)),
    [connections],
  );
  const agents = useMemo(
    () => listedAgents(entries ?? [], connectionIds),
    [connectionIds, entries],
  );
  const providerStatus = useMemo(
    () => new Map((entries ?? []).map((entry) => [entry.provider, entry.status])),
    [entries],
  );
  const keyring = (config as { secretStorage?: string } | null)?.secretStorage === "keyring";

  const apiKeyConnections = useMemo(
    () => connections.filter((connection) => connection.kind === "api_key"),
    [connections],
  );
  const localConnections = useMemo(
    () => connections.filter((connection) => connection.kind === "local"),
    [connections],
  );
  const addAction = useMemo(
    () => ({
      label: t("connections.add"),
      icon: Plus,
      onPress: () => setDialog({ tab: "api_key" }),
      testID: "connections-add",
    }),
    [t],
  );
  const closeDialog = useCallback(() => {
    setDialog(null);
    localRuntimes.refresh();
  }, [localRuntimes]);

  return (
    <View style={styles.page} testID="connections-screen">
      <PageHeading
        title={t("connections.title")}
        subtitle={t("connections.subtitle")}
        action={addAction}
      />
      <View style={isCompact ? styles.columnsCompact : styles.columns}>
        <View style={styles.mainColumn}>
          <AgentsSection
            serverId={serverId}
            agents={agents}
            agentInstall={agentInstall}
            usage={usage}
          />
          <ApiKeysSection
            connections={apiKeyConnections}
            status={providerStatus}
            keyring={keyring}
            onOpen={setDialog}
          />
          <LocalModelsSection
            serverId={serverId}
            runtimes={localRuntimes.runtimes}
            loading={localRuntimes.isLoading}
            connections={localConnections}
            onOpen={setDialog}
            agentInstall={agentInstall}
            onChanged={localRuntimes.refresh}
          />
        </View>
        <View style={isCompact ? undefined : styles.sideColumn}>
          <QuickTasksPanel serverId={serverId} />
        </View>
      </View>
      {dialog ? (
        <AddConnectionDialog
          serverId={serverId}
          target={dialog}
          connections={connections}
          runtimes={localRuntimes.runtimes ?? []}
          onClose={closeDialog}
        />
      ) : null}
    </View>
  );
}

// The agents Ganger offers, in this order. Others the daemon knows (Copilot, Pi, Oh My Pi,
// custom ones) are listed only once they are installed on this PC.
const AGENT_ORDER = ["claude", "codex", "opencode", "gemini", "grok"];

export function listedAgents(
  entries: ProviderSnapshotEntry[],
  connectionIds: Set<string>,
): ProviderSnapshotEntry[] {
  const rank = (provider: string) => {
    const index = AGENT_ORDER.indexOf(provider);
    return index === -1 ? AGENT_ORDER.length : index;
  };
  return entries
    .filter((entry) => !connectionIds.has(entry.provider))
    .filter((entry) => AGENT_ORDER.includes(entry.provider) || entry.status !== "unavailable")
    .sort((a, b) => rank(a.provider) - rank(b.provider));
}

const WINDOW_NAME_KEYS: Record<string, string> = {
  five_hour: "connections.agents.window.fiveHour",
  session: "connections.agents.window.fiveHour",
  weekly: "connections.agents.window.weekly",
  week: "connections.agents.window.weekly",
  seven_day: "connections.agents.window.weekly",
  monthly: "connections.agents.window.monthly",
  month: "connections.agents.window.monthly",
};

/** "Max plan · 62% of the 5-hour limit used": the plan and its fullest window. */
export function planSummary(
  report: UsageReportEntry | undefined,
  t: TFunction,
  locale?: string,
): string | null {
  if (!report) return null;
  const available =
    report.report.status === "available" ? report.report : report.lastSuccessful?.report;
  if (!available) return null;
  let fullest: { percent: number; name: string } | null = null;
  for (const window of available.windows) {
    const used = usedPercent(window);
    if (used === null || (fullest && fullest.percent >= used)) continue;
    const key = WINDOW_NAME_KEYS[window.id];
    fullest = { percent: used, name: key ? t(key) : window.label.toLowerCase() };
  }
  const limit = fullest
    ? t("connections.agents.limitUsed", {
        percent: formatPct(fullest.percent, locale),
        window: fullest.name,
      })
    : null;
  return [available.planLabel, limit].filter(Boolean).join(" · ") || null;
}

/** What the user still has to do before Ganger can use this agent, if anything. */
function agentSetupStep(
  entry: ProviderSnapshotEntry,
  agentInstall: AgentInstall,
  report: UsageReportEntry | undefined,
): "install" | "sign-in" | null {
  if (entry.enabled === false) return null;
  if (entry.status === "unavailable") {
    return agentInstall.canInstall(entry.provider) ? "install" : null;
  }
  if (entry.signInRequired || agentInstall.isSignedIn(entry.provider) === false) return "sign-in";
  // The vendor no longer accepts the agent's sign-in and it could not be renewed.
  return signInProblem(report) === entry.provider ? "sign-in" : null;
}

function signInProblem(report: UsageReportEntry | undefined): string | null {
  if (report?.report.status !== "unavailable" || report.report.problem.kind === "no_quota")
    return null;
  return report.report.problem.signIn ?? null;
}

function agentStatus(
  entry: ProviderSnapshotEntry,
  signedIn: boolean,
  t: TFunction,
): { tone: StatusTone; label: string } {
  if (entry.enabled === false) return { tone: "muted", label: t("connections.status.off") };
  switch (entry.status) {
    case "ready":
      return {
        tone: "success",
        label: signedIn ? t("connections.status.signedIn") : t("connections.status.ready"),
      };
    case "loading":
      return { tone: "muted", label: t("connections.status.checking") };
    case "error":
      return { tone: "danger", label: t("connections.status.problem") };
    default:
      return { tone: "muted", label: t("connections.status.notInstalled") };
  }
}

function agentSubtitle(entry: ProviderSnapshotEntry, plan: string | null, t: TFunction): string {
  if (entry.status === "unavailable") return t("connections.agents.notInstalled");
  if (entry.status === "error" && entry.error) return entry.error;
  if (plan) return plan;
  if (entry.provider === "opencode") return t("connections.agents.opencode");
  const modelCount = entry.models?.length ?? 0;
  const models = modelCount > 0 ? t("connections.models", { count: modelCount }) : null;
  return [entry.description, models].filter(Boolean).join(" · ") || t("connections.agents.ready");
}

function AgentsSection({
  serverId,
  agents,
  agentInstall,
  usage,
}: {
  serverId: string;
  agents: ProviderSnapshotEntry[];
  agentInstall: AgentInstall;
  usage: readonly UsageReportEntry[];
}) {
  const { t } = useTranslation();
  return (
    <PageSection
      title={t("connections.agents.title")}
      subtitle={t("connections.agents.subtitle")}
      testID="connections-agents"
    >
      {agents.length === 0 ? (
        <Text style={styles.empty}>{t("connections.agents.loading")}</Text>
      ) : (
        agents.map((entry, index) => (
          <AgentRow
            key={entry.provider}
            serverId={serverId}
            entry={entry}
            first={index === 0}
            agentInstall={agentInstall}
            report={usage.find((report) => report.sourceId === entry.provider)}
          />
        ))
      )}
    </PageSection>
  );
}

function AgentRow({
  serverId,
  entry,
  first,
  agentInstall,
  report,
}: {
  serverId: string;
  entry: ProviderSnapshotEntry;
  first: boolean;
  agentInstall: AgentInstall;
  report: UsageReportEntry | undefined;
}) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const { refresh } = useProvidersSnapshot(serverId);
  const openProviderSettings = useProviderSettingsStore((state) => state.open);
  const label = agentName(entry);
  const busy = agentInstall.busy === entry.provider;
  const step = agentSetupStep(entry, agentInstall, report);
  const plan = planSummary(report, t, i18n.resolvedLanguage);
  // A plan report means the agent is signed in to the user's own account.
  const signedIn = agentInstall.isSignedIn(entry.provider) === true || plan !== null;
  const status = useMemo(() => {
    if (busy) return { tone: "muted" as const, label: t("connections.status.inTerminal") };
    if (step === "sign-in")
      return { tone: "warning" as const, label: t("connections.status.notSignedIn") };
    return agentStatus(entry, signedIn, t);
  }, [busy, entry, signedIn, step, t]);
  const { install, signIn } = agentInstall;
  const action = useMemo(() => {
    if (busy) return null;
    if (step === null) {
      return {
        label: t("connections.manage"),
        onPress: () => openProviderSettings({ serverId, provider: entry.provider }),
      };
    }
    const run = step === "install" ? install : signIn;
    return {
      label: step === "install" ? t("connections.agents.install") : t("connections.agents.signIn"),
      testID: `connections-agent-${step}-${entry.provider}`,
      onPress: () => {
        void run(entry.provider).then((result) => {
          if (result === "failed") {
            toast.error(t("connections.agents.installNoTerminal"));
            return null;
          }
          return refresh([entry.provider]);
        });
      },
    };
  }, [
    busy,
    entry.provider,
    install,
    openProviderSettings,
    refresh,
    serverId,
    signIn,
    step,
    t,
    toast,
  ]);
  let subtitle = agentSubtitle(entry, plan, t);
  if (busy) subtitle = t("connections.agents.installInTerminal");
  else if (step === "install") subtitle = t("connections.agents.installHint");
  else if (step === "sign-in") subtitle = t("connections.agents.signInHint");
  return (
    <ListRow
      first={first}
      letter={agentLetter(entry)}
      title={label}
      subtitle={subtitle}
      status={status}
      action={action}
      testID={`connections-agent-${entry.provider}`}
    />
  );
}

// Codex's tile carries an X, as on the boards, so it does not read as a second C beside Claude.
function agentLetter(entry: ProviderSnapshotEntry): string {
  if (entry.provider === "codex") return "X";
  return agentName(entry).charAt(0).toUpperCase();
}

function ApiKeysSection({
  connections,
  status,
  keyring,
  onOpen,
}: {
  connections: ApiConnection[];
  status: Map<string, ProviderStatus>;
  keyring: boolean;
  onOpen: (target: AddConnectionTarget) => void;
}) {
  const { t } = useTranslation();
  const customAction = useMemo(
    () => ({
      label: t("connections.addShort"),
      onPress: () => onOpen({ tab: "api_key", service: "custom" }),
    }),
    [onOpen, t],
  );
  return (
    <PageSection
      title={t("connections.apiKeys.title")}
      subtitle={
        keyring ? t("connections.apiKeys.subtitle") : t("connections.apiKeys.subtitleConfig")
      }
      testID="connections-api-keys"
    >
      {connections.map((connection, index) => (
        <ConnectionRow
          key={connection.providerId}
          connection={connection}
          status={status.get(connection.providerId)}
          first={index === 0}
          onOpen={onOpen}
        />
      ))}
      <ListRow
        first={connections.length === 0}
        letter="+"
        title={t("connections.apiKeys.customTitle")}
        subtitle={t("connections.apiKeys.customSubtitle")}
        action={customAction}
        testID="connections-api-key-custom"
      />
    </PageSection>
  );
}

function ConnectionRow({
  connection,
  status: providerStatus,
  first,
  onOpen,
}: {
  connection: ApiConnection;
  status: ProviderStatus | undefined;
  first: boolean;
  onOpen: (target: AddConnectionTarget) => void;
}) {
  const { t } = useTranslation();
  const action = useMemo(
    () => ({
      label: t("connections.edit"),
      onPress: () => onOpen({ tab: connection.kind, providerId: connection.providerId }),
    }),
    [connection.kind, connection.providerId, onOpen, t],
  );
  const status = useMemo(() => {
    if (providerStatus === "ready") {
      return { tone: "success" as const, label: t("connections.status.working") };
    }
    if (providerStatus === "error") {
      return { tone: "danger" as const, label: t("connections.status.problem") };
    }
    return { tone: "muted" as const, label: t("connections.status.checking") };
  }, [providerStatus, t]);
  return (
    <ListRow
      first={first}
      letter={connection.label.charAt(0).toUpperCase()}
      title={connection.label}
      subtitle={`${connection.host} · ${t("connections.modelsPicked", { count: connection.models.length })}`}
      status={status}
      action={action}
      testID={`connections-api-key-${connection.providerId}`}
    />
  );
}

function runtimeSubtitle(runtime: LocalModelRuntimePayload, t: TFunction): string {
  const host = runtime.baseUrl
    .replace(/^https?:\/\/(127\.0\.0\.1|localhost)/, "localhost")
    .replace(/\/v1$/, "");
  if (!runtime.installed) return t("connections.local.notFound");
  if (!runtime.running) return `${host} · ${t("connections.local.serverOff")}`;
  if (runtime.models.length === 0) return `${host} · ${t("connections.local.noModels")}`;
  const shown = runtime.models.slice(0, 2).join(", ");
  const more = runtime.models.length - 2;
  return more > 0
    ? `${host} · ${t("connections.local.modelsAndMore", { models: shown, count: more })}`
    : `${host} · ${shown}`;
}

// Ollama's tile carries an L, as on the boards, for the local models it runs.
function runtimeLetter(runtime: LocalModelRuntimePayload): string {
  if (runtime.id === "ollama") return "L";
  if (runtime.id === "lmstudio") return "S";
  return runtime.label.charAt(0).toUpperCase();
}

function LocalModelsSection({
  serverId,
  runtimes,
  loading,
  connections,
  onOpen,
  agentInstall,
  onChanged,
}: {
  serverId: string;
  runtimes: LocalModelRuntimePayload[] | null;
  loading: boolean;
  connections: ApiConnection[];
  onOpen: (target: AddConnectionTarget) => void;
  agentInstall: AgentInstall;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  return (
    <PageSection
      title={t("connections.local.title")}
      subtitle={t("connections.local.subtitle")}
      testID="connections-local"
    >
      {runtimes === null ? (
        <Text style={styles.empty}>
          {loading ? t("connections.local.looking") : t("connections.local.unavailable")}
        </Text>
      ) : (
        runtimes.map((runtime, index) => (
          <RuntimeRow
            key={runtime.id}
            serverId={serverId}
            runtime={runtime}
            connection={connections.find((connection) => connection.baseUrl === runtime.baseUrl)}
            first={index === 0}
            onOpen={onOpen}
            agentInstall={agentInstall}
            onChanged={onChanged}
          />
        ))
      )}
    </PageSection>
  );
}

function RuntimeRow({
  serverId,
  runtime,
  connection,
  first,
  onOpen,
  agentInstall,
  onChanged,
}: {
  serverId: string;
  runtime: LocalModelRuntimePayload;
  connection: ApiConnection | undefined;
  first: boolean;
  onOpen: (target: AddConnectionTarget) => void;
  agentInstall: AgentInstall;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const {
    supported: canStart,
    starting: startingId,
    run: startRuntime,
  } = useStartLocalRuntime(serverId);
  const busy = agentInstall.busy === runtime.id;
  const starting = startingId === runtime.id;
  const offerInstall = !runtime.installed && agentInstall.canInstall(runtime.id);
  const { install } = agentInstall;
  const action = useMemo(() => {
    if (busy || starting) return null;
    if (offerInstall) {
      return {
        label: t("connections.agents.install"),
        testID: `connections-local-install-${runtime.id}`,
        onPress: () => {
          void install(runtime.id).then((result) => {
            if (result === "failed") toast.error(t("connections.agents.installNoTerminal"));
            else onChanged();
            return null;
          });
        },
      };
    }
    if (runtime.installed && !runtime.running && canStart) {
      return {
        label: t("connections.local.start"),
        testID: `connections-local-start-${runtime.id}`,
        onPress: () => {
          void startRuntime(runtime.id).then((error) => {
            if (error) toast.error(error);
            onChanged();
            return null;
          });
        },
      };
    }
    if (!runtime.running) return null;
    return {
      label: connection ? t("connections.local.models") : t("connections.addShort"),
      onPress: () =>
        onOpen(
          connection
            ? { tab: "local", providerId: connection.providerId }
            : { tab: "local", runtimeId: runtime.id },
        ),
    };
  }, [
    busy,
    connection,
    install,
    offerInstall,
    onChanged,
    onOpen,
    runtime.id,
    runtime.installed,
    runtime.running,
    canStart,
    startRuntime,
    starting,
    t,
    toast,
  ]);
  let status: { tone: StatusTone; label: string };
  if (busy) status = { tone: "muted", label: t("connections.status.inTerminal") };
  else if (starting) status = { tone: "muted", label: t("connections.status.starting") };
  else if (runtime.running) status = { tone: "success", label: t("connections.status.running") };
  else if (runtime.installed) status = { tone: "warning", label: t("connections.status.stopped") };
  else status = { tone: "muted", label: t("connections.status.notInstalled") };
  let subtitle = runtimeSubtitle(runtime, t);
  if (busy) subtitle = t("connections.agents.installInTerminal");
  else if (offerInstall) subtitle = t("connections.local.installHint");

  return (
    <ListRow
      first={first}
      letter={runtimeLetter(runtime)}
      title={runtime.label}
      subtitle={subtitle}
      status={status}
      action={action}
      testID={`connections-local-${runtime.id}`}
    />
  );
}

const styles = StyleSheet.create((theme) => ({
  page: {
    gap: 16,
  },
  columns: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 24,
  },
  columnsCompact: {
    gap: 16,
  },
  mainColumn: {
    flex: 1,
    minWidth: 0,
    gap: 16,
  },
  sideColumn: {
    width: 302,
  },
  empty: {
    color: theme.colors.foregroundSecondary,
    fontSize: 12.5 * theme.textScale,
    padding: 16,
  },
}));
