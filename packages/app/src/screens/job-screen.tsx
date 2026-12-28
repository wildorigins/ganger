import { router, useLocalSearchParams } from "expo-router";
import {
  FileText,
  GitCompare,
  Globe,
  MessageSquare,
  SquareTerminal,
  type LucideIcon,
} from "lucide-react-native";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import type { AgentPermissionRequest } from "@ganger/protocol/agent-types";
import {
  classifyJobCommand,
  JOB_LABELS,
  type JobAction,
  type JobActionLevel,
  type JobCheckpoint,
} from "@ganger/protocol/jobs";
import { useIsCompactFormFactor } from "@/constants/layout";
import { PressHighlight } from "@/components/ui/press-highlight";
import { getIsElectron } from "@/constants/platform";
import { useToast } from "@/contexts/toast-api-context";
import { useProvidersSnapshot } from "@/hooks/use-providers-snapshot";
import { ComposerEditingScope } from "@/composer/editing-session";
import {
  createPaneFocusContextValue,
  PaneFocusProvider,
  PaneProvider,
} from "@/panels/pane-context";
import { ensurePanelsRegistered } from "@/panels/register-panels";
import { getHostRuntimeStore, useHostRuntimeClient } from "@/runtime/host-runtime";
import {
  buildWorkspacePaneContentModel,
  WorkspacePaneContent,
} from "@/screens/workspace/workspace-pane-content";
import type { WorkspaceTabDescriptor } from "@/screens/workspace/workspace-tabs-types";
import { SheetPaneHostProvider, type SheetPaneHost } from "@/screens/workspace/sheet-pane/host";
import { DiffDocumentWorkspaceCacheProvider } from "@/git/diff-document/workspace-cache";
import { WorkspaceFocusProvider } from "@/workspace/focus";
import { useSessionStore, type Agent, type WorkspaceDescriptor } from "@/stores/session-store";
import { useWorkspace } from "@/stores/session-store-hooks";
import { navigateToWorkspace } from "@/stores/navigation-active-workspace-store";
import { openDesktopTarget, useDesktopOpenTargets } from "@/workspace/desktop-open-targets";
import { buildWorkspaceTabPersistenceKey, type WorkspaceTabTarget } from "@/workspace-tabs/model";
import { confirmDialog } from "@/utils/confirm-dialog";
import { buildBoardRoute, buildHostCompareRoute } from "@/utils/host-routes";
import type { Theme } from "@/styles/theme";
import { pickSecondAttemptProvider, startSecondAttempt } from "@/board/attempts";
import { PLAN_LABELS } from "@/board/board-model";
import { JobChat, useJobStreamItems } from "@/board/job-chat";
import { JobChecksBar } from "@/board/job-checks";
import { JobDetailsPanel } from "@/board/job-details";
import { useChatTerminalId } from "@/panels/open-in-terminal";
import { toErrorMessage } from "@/utils/error-messages";
import { JobHeader, useAttemptGroup, useRequestedJobView, type JobView } from "@/board/job-header";
import { JobPreview } from "@/board/job-preview";
import { useJobPreviewUrl } from "@/project-setup/use-job-preview";
import {
  countEditedFiles,
  jobActivityKey,
  readJobChecks,
  type JobChecks,
} from "@/board/job-timeline";
import { formatClock } from "@/board/job-usage";
import { useBoardClock } from "@/board/use-board";
import { useStopJobShortcut } from "@/board/job-shortcuts";
import { useJobRoles } from "@/board/use-job-roles";
import { useJobState } from "@/board/use-job-state";
import { agentNameFor } from "@/connections/agent-name";
import { readProjectCheckResults, type ReviewCheck } from "@/job-review/model";

type JobTab = "chat" | "preview" | "changes" | "terminal" | "files";

interface JobTabEntry {
  id: JobTab;
  /** An i18n key. */
  label: string;
  icon: LucideIcon;
}

const JOB_TABS: readonly JobTabEntry[] = [
  { id: "preview", label: "board.job.tabs.preview", icon: Globe },
  { id: "changes", label: "board.job.tabs.changes", icon: GitCompare },
  { id: "terminal", label: "board.job.tabs.terminal", icon: SquareTerminal },
  { id: "files", label: "board.job.tabs.files", icon: FileText },
];

// A phone shows the chat as one more tab, since there is no room beside it.
const COMPACT_JOB_TABS: readonly JobTabEntry[] = [
  { id: "chat", label: "board.job.tabs.chat", icon: MessageSquare },
  ...JOB_TABS,
];

const secondaryIconMapping = (theme: Theme) => ({ color: theme.colors.foregroundSecondary });
const foregroundIconMapping = (theme: Theme) => ({ color: theme.colors.foreground });
const TAB_ICONS = new Map(
  COMPACT_JOB_TABS.map((tab) => [tab.id, withUnistyles(tab.icon)] as const),
);

const CHAT_PANE_FOCUS = createPaneFocusContextValue({
  isWorkspaceFocused: true,
  isPaneFocused: true,
});

function useJobAgent(serverId: string, agentId: string): Agent | null {
  return useSessionStore((state) => state.sessions[serverId]?.agents.get(agentId) ?? null);
}

/**
 * Tells the host this job's chat is on screen, as the workspace screen does for its tabs, so its
 * timeline catches up and stays live.
 */
function useViewedJobTimeline(serverId: string, agentId: string): void {
  const viewedTimelineSync = useSessionStore(
    (state) => state.sessions[serverId]?.viewedTimelineSync ?? null,
  );
  useEffect(() => {
    void getHostRuntimeStore()
      .prepareAgentTimeline(serverId, agentId)
      .catch(() => undefined);
  }, [agentId, serverId]);
  useLayoutEffect(() => {
    if (!viewedTimelineSync) return;
    const key = `job:${agentId}`;
    viewedTimelineSync.replaceVisibleAgentIds(key, [agentId]);
    return () => viewedTimelineSync.replaceVisibleAgentIds(key, []);
  }, [agentId, viewedTimelineSync]);
}

/** The local address a workspace service listens on, for the Preview tab to open. */
function previewUrlFor(scripts: { port: number | null }[] | undefined): string | null {
  const port = scripts?.find((script) => script.port)?.port;
  return port ? `http://localhost:${port}` : null;
}

function buildJobPaneContent(input: {
  serverId: string;
  workspaceId: string;
  tab: WorkspaceTabDescriptor;
  host: "main" | "sheet";
  onOpenTab: (target: WorkspaceTabTarget) => void;
  onCloseCurrentTab: () => void;
}) {
  return buildWorkspacePaneContentModel({
    tab: input.tab,
    normalizedServerId: input.serverId,
    normalizedWorkspaceId: input.workspaceId,
    host: input.host,
    onOpenTab: input.onOpenTab,
    onOpenPreferredTarget: input.onOpenTab,
    onCloseCurrentTab: input.onCloseCurrentTab,
    onRetargetCurrentTab: input.onOpenTab,
    onSetCurrentTabState: () => undefined,
    onOpenWorkspaceFile: () => input.onOpenTab({ kind: "files" }),
    onOpenImportSheet: () => undefined,
  });
}

/** The workspace contexts the panes expect, which the workspace screen gives its own tabs. */
function JobPaneProviders({
  serverId,
  workspaceId,
  onOpenTab,
  children,
}: {
  serverId: string;
  workspaceId: string;
  onOpenTab: (target: WorkspaceTabTarget) => void;
  children: ReactNode;
}) {
  const workspaceKey =
    buildWorkspaceTabPersistenceKey({ serverId, workspaceId }) ?? `${serverId}:${workspaceId}`;
  const sheetPaneHost = useMemo<SheetPaneHost>(
    () => ({
      workspaceKey,
      serverId,
      workspaceId,
      isWorkspaceFocused: true,
      buildContent: (tab, closeCurrentTab) =>
        buildJobPaneContent({
          serverId,
          workspaceId,
          tab,
          host: "sheet",
          onOpenTab,
          onCloseCurrentTab: closeCurrentTab,
        }),
    }),
    [onOpenTab, serverId, workspaceId, workspaceKey],
  );
  return (
    <WorkspaceFocusProvider workspaceKey={workspaceKey}>
      <DiffDocumentWorkspaceCacheProvider>
        <SheetPaneHostProvider value={sheetPaneHost}>{children}</SheetPaneHostProvider>
      </DiffDocumentWorkspaceCacheProvider>
    </WorkspaceFocusProvider>
  );
}

/** Hosts one workspace panel outside the workspace screen, so the job view reuses its panes. */
const JobPanel = memo(function JobPanel({
  serverId,
  workspaceId,
  target,
  interactive,
  onOpenTab,
}: {
  serverId: string;
  workspaceId: string;
  target: WorkspaceTabTarget;
  interactive: boolean;
  onOpenTab: (target: WorkspaceTabTarget) => void;
}) {
  const tab = useMemo<WorkspaceTabDescriptor>(() => {
    const tabId = `job:${JSON.stringify(target)}`;
    return { key: tabId, tabId, kind: target.kind, target };
  }, [target]);
  const content = useMemo(
    () =>
      buildJobPaneContent({
        serverId,
        workspaceId,
        tab,
        host: "main",
        onOpenTab,
        onCloseCurrentTab: () => undefined,
      }),
    [onOpenTab, serverId, tab, workspaceId],
  );
  return <WorkspacePaneContent content={content} isWorkspaceFocused isPaneFocused={interactive} />;
});

/** Gives the job's chat the pane its composer, tracks and editing state expect of a chat tab. */
function JobChatPane({
  serverId,
  workspaceId,
  agentId,
  onOpenTab,
  children,
}: {
  serverId: string;
  workspaceId: string;
  agentId: string;
  onOpenTab: (target: WorkspaceTabTarget) => void;
  children: ReactNode;
}) {
  const tabId = `job-chat:${agentId}`;
  const pane = useMemo(() => {
    const target: WorkspaceTabTarget = { kind: "agent", agentId };
    return buildJobPaneContent({
      serverId,
      workspaceId,
      tab: { key: tabId, tabId, kind: target.kind, target },
      host: "main",
      onOpenTab,
      onCloseCurrentTab: () => router.navigate(buildBoardRoute()),
    }).paneContextValue;
  }, [agentId, onOpenTab, serverId, tabId, workspaceId]);
  return (
    <PaneProvider value={pane}>
      <PaneFocusProvider value={CHAT_PANE_FOCUS}>
        <ComposerEditingScope tabId={tabId} targetKey={agentId}>
          {children}
        </ComposerEditingScope>
      </PaneFocusProvider>
    </PaneProvider>
  );
}

function JobTabButton({
  tab,
  active,
  onSelect,
  showIcon,
  count,
}: {
  tab: JobTabEntry;
  showIcon: boolean;
  count: number | null;
  active: boolean;
  onSelect: (tab: JobTab) => void;
}) {
  const { t } = useTranslation();
  const Icon = TAB_ICONS.get(tab.id);
  const select = useCallback(() => onSelect(tab.id), [onSelect, tab.id]);
  return (
    <PressHighlight
      accessibilityRole="tab"
      accessibilityState={active ? SELECTED : UNSELECTED}
      onPress={select}
      style={styles.tab}
      testID={`job-tab-${tab.id}`}
    >
      {Icon && showIcon ? (
        <Icon
          size={15}
          strokeWidth={2}
          uniProps={active ? foregroundIconMapping : secondaryIconMapping}
        />
      ) : null}
      <Text numberOfLines={1} style={[styles.tabLabel, active && styles.tabLabelActive]}>
        {t(tab.label)}
      </Text>
      {count !== null ? <Text style={styles.tabCount}>{count}</Text> : null}
      {active ? <View style={styles.tabUnderline} /> : null}
    </PressHighlight>
  );
}

const SELECTED = { selected: true } as const;
const UNSELECTED = { selected: false } as const;

function useOpenFolder(path: string | null) {
  const toast = useToast();
  const { t } = useTranslation();
  const isElectron = getIsElectron();
  const { targets } = useDesktopOpenTargets({ isLocalExecution: isElectron && Boolean(path) });
  const fileManager = targets.find((target) => target.kind === "file-manager");
  const open = useCallback(() => {
    if (!fileManager || !path) return;
    void openDesktopTarget({ editorId: fileManager.id, workspacePath: path }).catch(() =>
      toast.error(t("board.job.openFolderFailed")),
    );
  }, [fileManager, path, t, toast]);
  return isElectron && fileManager && path ? open : null;
}

/**
 * The terminal the job's chat is in, or else the job's first terminal, made when the workspace has
 * none.
 */
function useJobTerminal(input: {
  chatTerminalId: string | null;
  serverId: string;
  workspaceId: string | null;
  directory: string | null;
  wanted: boolean;
}): string | null {
  const client = useHostRuntimeClient(input.serverId);
  const [terminalId, setTerminalId] = useState<string | null>(null);
  const { chatTerminalId } = input;
  useEffect(() => {
    if (
      !input.wanted ||
      chatTerminalId ||
      terminalId ||
      !client ||
      !input.directory ||
      !input.workspaceId
    )
      return;
    let cancelled = false;
    const workspaceId = input.workspaceId;
    const directory = input.directory;
    void (async () => {
      const listed = await client.listTerminals(directory, undefined, { workspaceId });
      const existing = listed.terminals?.[0]?.id;
      const id =
        existing ??
        (await client.createTerminal(directory, undefined, undefined, { workspaceId })).terminal
          ?.id;
      if (!cancelled && id) setTerminalId(id);
    })().catch((error) => console.warn("[Job] Terminal did not open", error));
    return () => {
      cancelled = true;
    };
  }, [chatTerminalId, client, input.directory, input.wanted, input.workspaceId, terminalId]);
  return chatTerminalId ?? terminalId;
}

function JobTools({
  serverId,
  workspaceId,
  directory,
  agentId,
  tabs,
  tab,
  onSelectTab,
  previewUrl,
  changedFiles,
  checks,
  projectChecks,
  reviewerLabel,
  showChecks,
}: {
  serverId: string;
  workspaceId: string;
  directory: string | null;
  agentId: string;
  tabs: readonly JobTabEntry[];
  tab: JobTab;
  onSelectTab: (tab: JobTab) => void;
  previewUrl: string | null;
  changedFiles: number;
  checks: JobChecks;
  projectChecks: readonly ReviewCheck[] | null;
  reviewerLabel: string | null;
  showChecks: boolean;
}) {
  const terminalId = useJobTerminal({
    chatTerminalId: useChatTerminalId(serverId, agentId),
    serverId,
    workspaceId,
    directory,
    wanted: tab === "terminal",
  });
  const openTab = useCallback(
    (target: WorkspaceTabTarget) => {
      if (target.kind === "files" || target.kind === "file") onSelectTab("files");
      else if (target.kind === "working_diff" || target.kind === "changes_tree")
        onSelectTab("changes");
      else navigateToWorkspace({ serverId, workspaceId, target });
    },
    [onSelectTab, serverId, workspaceId],
  );
  const target = useMemo<WorkspaceTabTarget | null>(() => {
    if (tab === "chat") return { kind: "agent", agentId };
    if (tab === "changes") return { kind: "working_diff" };
    if (tab === "terminal") return terminalId ? { kind: "terminal", terminalId } : null;
    if (tab === "files") return { kind: "files" };
    return null;
  }, [agentId, tab, terminalId]);

  return (
    <View style={styles.tools}>
      <View style={styles.tabs} accessibilityRole="tablist">
        {tabs.map((entry) => (
          <JobTabButton
            key={entry.id}
            tab={entry}
            active={entry.id === tab}
            onSelect={onSelectTab}
            showIcon={tabs.length === JOB_TABS.length}
            count={entry.id === "changes" && changedFiles > 0 ? changedFiles : null}
          />
        ))}
      </View>
      <View style={styles.toolBody}>
        {tab === "preview" ? <JobPreview initialUrl={previewUrl} /> : null}
        {target ? (
          <JobPanel
            key={JSON.stringify(target)}
            serverId={serverId}
            workspaceId={workspaceId}
            target={target}
            interactive
            onOpenTab={openTab}
          />
        ) : null}
      </View>
      {showChecks ? (
        <JobChecksBar checks={checks} projectChecks={projectChecks} reviewerLabel={reviewerLabel} />
      ) : null}
    </View>
  );
}

/** The chat has its own column on wide screens, so only a phone opens on it or lists it as a tab. */
function resolveJobTab(picked: JobTab | null, isCompact: boolean): JobTab {
  if (isCompact) return picked ?? "chat";
  return picked && picked !== "chat" ? picked : "preview";
}

function useProviderLabel(serverId: string) {
  const { entries } = useProvidersSnapshot(serverId);
  return useCallback(
    (provider: string | null | undefined) => {
      if (!provider) return null;
      return agentNameFor(provider, entries);
    },
    [entries],
  );
}

/** What the job's buttons do: change its levels, go back to a checkpoint, try it again. */
function useJobActions(agent: Agent | null, workspace: WorkspaceDescriptor | null) {
  const { t } = useTranslation();
  const toast = useToast();
  const client = useHostRuntimeClient(agent?.serverId ?? "");
  const jobState = useJobState(agent?.serverId ?? "", agent?.id ?? "");
  const roles = useJobRoles(agent?.serverId ?? null);
  const { entries } = useProvidersSnapshot(agent?.serverId ?? null);
  const [attemptBusy, setAttemptBusy] = useState(false);

  const setLevel = useCallback(
    async (action: JobAction, level: JobActionLevel) => {
      if (!client || !agent) return;
      try {
        await client.updateAgent(agent.id, { labels: { [JOB_LABELS.permission(action)]: level } });
        await jobState.refetch();
      } catch (error) {
        toast.error(error instanceof Error ? error.message : t("job.details.changeFailed"));
      }
    },
    [agent, client, jobState, t, toast],
  );
  const changeLevel = useCallback(
    (action: JobAction, level: JobActionLevel) => void setLevel(action, level),
    [setLevel],
  );
  const alwaysAllow = useCallback(
    async (request: AgentPermissionRequest) => {
      const detail = request.detail;
      if (!detail) return;
      const action: JobAction =
        detail.type === "shell" ? classifyJobCommand(detail.command) : "edit";
      await setLevel(action, "allowed");
    },
    [setLevel],
  );
  const restore = useCallback(
    (checkpoint: JobCheckpoint) => {
      if (!client || !agent) return;
      const time = formatClock(new Date(checkpoint.at));
      void (async () => {
        const confirmed = await confirmDialog({
          title: t("job.details.confirmTitle", { time }),
          message: t("job.details.confirmMessage", { time }),
          confirmLabel: t("job.details.confirm"),
        });
        if (!confirmed) return;
        try {
          jobState.replace(await client.restoreJobCheckpoint(agent.id, checkpoint.id));
          toast.show(t("job.details.restored", { time }));
        } catch (error) {
          toast.error(error instanceof Error ? error.message : t("job.details.restoreFailed"));
        }
      })();
    },
    [agent, client, jobState, t, toast],
  );
  const available = useMemo(
    () =>
      (entries ?? [])
        .filter((entry) => entry.enabled !== false && entry.status !== "unavailable")
        .map((entry) => entry.provider),
    [entries],
  );
  const secondProvider = agent
    ? pickSecondAttemptProvider(agent.provider, available, [
        roles.reviewer?.provider,
        roles.worker?.provider,
        "codex",
        "claude",
      ])
    : null;
  const secondAttempt = useCallback(() => {
    if (!client || !agent || !workspace || !secondProvider) return;
    setAttemptBusy(true);
    void startSecondAttempt(client, {
      agent: { id: agent.id, title: agent.title, labels: agent.labels },
      provider: secondProvider,
      projectId: workspace.projectId,
      repoRoot: workspace.projectRootPath,
    })
      .then((group) => {
        const label = entries?.find((entry) => entry.provider === secondProvider)?.label;
        toast.show(t("job.header.startedAttempt", { agent: label ?? secondProvider }));
        router.navigate(buildHostCompareRoute(agent.serverId, group));
        return null;
      })
      .catch((error: unknown) =>
        toast.error(error instanceof Error ? error.message : t("job.header.attemptFailed")),
      )
      .finally(() => setAttemptBusy(false));
  }, [agent, client, entries, secondProvider, t, toast, workspace]);
  const hasAttempt = useAttemptGroup(agent) !== null;
  return {
    jobState,
    changeLevel,
    alwaysAllow,
    restore,
    secondAttempt: secondProvider && workspace && !hasAttempt ? secondAttempt : null,
    attemptBusy,
  };
}

function useJobView(agentId: string) {
  const params = useLocalSearchParams<{ view?: string }>();
  const [view, setView] = useState<JobView>(params.view === "details" ? "details" : "work");
  const requestedView = useRequestedJobView((state) => state.views[agentId] ?? null);
  const clearRequestedView = useRequestedJobView((state) => state.clear);
  useEffect(() => {
    if (!requestedView) return;
    setView(requestedView);
    clearRequestedView(agentId);
  }, [agentId, clearRequestedView, requestedView]);
  const toggleView = useCallback(
    () => setView((current) => (current === "work" ? "details" : "work")),
    [],
  );
  return { view, setView, toggleView };
}

function JobBody({
  agent,
  workspaceId,
  workspace,
  view,
  tab,
  onSelectTab,
  onOpenTab,
}: {
  agent: Agent;
  workspaceId: string;
  workspace: WorkspaceDescriptor | null;
  view: JobView;
  tab: JobTab;
  onSelectTab: (tab: JobTab) => void;
  onOpenTab: (target: WorkspaceTabTarget) => void;
}) {
  const { t } = useTranslation();
  const isCompact = useIsCompactFormFactor();
  const items = useJobStreamItems(agent.serverId, agent.id);
  const checks = useMemo(() => readJobChecks(items), [items]);
  const changedFiles = useMemo(() => countEditedFiles(items), [items]);
  const providerLabel = useProviderLabel(agent.serverId);
  const actions = useJobActions(agent, workspace);
  const now = useBoardClock();
  const details = view === "details" && !isCompact;
  // Starts the project's run command on a free port, as Project setup describes.
  const appUrl = useJobPreviewUrl({
    serverId: agent.serverId,
    workspaceId: agent.workspaceId ?? null,
    scripts: workspace?.scripts,
    wanted: !isCompact,
  });
  const previewUrl =
    appUrl ??
    previewUrlFor(workspace?.scripts) ??
    (checks.serverPort ? `http://localhost:${checks.serverPort}` : null);
  return (
    <View style={styles.body}>
      {isCompact ? null : (
        <View style={details ? styles.chatWide : styles.chat}>
          <JobChatPane
            serverId={agent.serverId}
            workspaceId={workspaceId}
            agentId={agent.id}
            onOpenTab={onOpenTab}
          >
            <JobChat
              agent={agent}
              workspaceId={workspaceId}
              providerLabel={providerLabel(agent.provider) ?? agent.provider}
              activity={agent.status === "running" ? t(jobActivityKey(items)) : null}
              wide={details}
              permissions={actions.jobState.state?.permissions ?? null}
              onAlwaysAllow={actions.alwaysAllow}
            />
          </JobChatPane>
        </View>
      )}
      {details ? (
        <JobDetailsPanel
          state={actions.jobState.state}
          now={now}
          onChangeLevel={actions.changeLevel}
          onRestore={actions.restore}
        />
      ) : (
        <JobTools
          serverId={agent.serverId}
          workspaceId={workspaceId}
          directory={workspace?.workspaceDirectory ?? null}
          agentId={agent.id}
          tabs={isCompact ? COMPACT_JOB_TABS : JOB_TABS}
          tab={tab}
          onSelectTab={onSelectTab}
          previewUrl={previewUrl}
          changedFiles={changedFiles}
          checks={checks}
          projectChecks={readProjectCheckResults(agent.labels)}
          reviewerLabel={providerLabel(agent.labels[PLAN_LABELS.reviewer])}
          showChecks={!isCompact}
        />
      )}
    </View>
  );
}

export function JobScreen({ serverId, agentId }: { serverId: string; agentId: string }) {
  ensurePanelsRegistered();
  const { t } = useTranslation();
  const agent = useJobAgent(serverId, agentId);
  useViewedJobTimeline(serverId, agentId);
  const workspace = useWorkspace(serverId, agent?.workspaceId ?? null);
  const isCompact = useIsCompactFormFactor();
  const [pickedTab, setTab] = useState<JobTab | null>(null);
  const { view, setView, toggleView } = useJobView(agentId);
  const tab = resolveJobTab(pickedTab, isCompact);
  const toast = useToast();
  const terminalClient = useHostRuntimeClient(serverId);
  const canMoveToTerminal = agent?.capabilities?.supportsOpenInTerminal === true;
  const openTerminal = useCallback(() => {
    const show = () => {
      setView("work");
      setTab("terminal");
    };
    if (!canMoveToTerminal || !terminalClient) {
      show();
      return;
    }
    void terminalClient
      .openAgentInTerminal(agentId)
      .then(show, (error: unknown) => toast.error(toErrorMessage(error)));
  }, [agentId, canMoveToTerminal, setView, terminalClient, toast]);
  const openFolder = useOpenFolder(workspace?.workspaceDirectory ?? null);
  const actions = useJobActions(agent, workspace);
  const stopClient = useHostRuntimeClient(serverId);
  const stop = useCallback(() => void stopClient?.cancelAgent(agentId), [agentId, stopClient]);
  useStopJobShortcut(agentId, agent?.status === "running", stop);
  const openChatTab = useCallback(
    (target: WorkspaceTabTarget) => {
      if (agent?.workspaceId)
        navigateToWorkspace({ serverId, workspaceId: agent.workspaceId, target });
    },
    [agent?.workspaceId, serverId],
  );

  if (!agent?.workspaceId) {
    return (
      <View style={styles.empty}>
        <Text style={styles.emptyText}>
          {t(agent ? "board.job.noWorkspace" : "board.job.loading")}
        </Text>
      </View>
    );
  }

  return (
    <View style={styles.screen} testID="job-screen">
      <JobHeader
        agent={agent}
        projectName={agent.projectPlacement?.projectName ?? workspace?.projectDisplayName ?? null}
        view={view}
        compact={isCompact}
        onToggleView={toggleView}
        onOpenFolder={openFolder}
        onOpenTerminal={openTerminal}
        onSecondAttempt={actions.secondAttempt}
        attemptBusy={actions.attemptBusy}
      />
      <JobPaneProviders serverId={serverId} workspaceId={agent.workspaceId} onOpenTab={openChatTab}>
        <JobBody
          agent={agent}
          workspaceId={agent.workspaceId}
          workspace={workspace}
          view={view}
          tab={tab}
          onSelectTab={setTab}
          onOpenTab={openChatTab}
        />
      </JobPaneProviders>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  screen: {
    flex: 1,
    minWidth: 0,
    backgroundColor: theme.colors.surface0,
  },
  empty: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.colors.surface0,
  },
  emptyText: {
    fontSize: theme.fontSize.base,
    color: theme.colors.foregroundMuted,
  },
  body: {
    flex: 1,
    minHeight: 0,
    flexDirection: "row",
  },
  chat: {
    width: 452,
    flexShrink: 0,
    borderRightWidth: 1,
    borderRightColor: theme.colors.border,
  },
  chatWide: {
    flex: 1,
    minWidth: 0,
  },
  tools: {
    flex: 1,
    minWidth: 0,
  },
  tabs: {
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "stretch",
    paddingHorizontal: 8,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  tab: {
    height: 40,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 12,
  },
  tabUnderline: {
    position: "absolute",
    left: 12,
    right: 12,
    bottom: 0,
    height: 2,
    borderRadius: 1,
    backgroundColor: theme.colors.accent,
  },
  tabLabel: {
    fontSize: 13,
    color: theme.colors.foregroundSecondary,
  },
  tabLabelActive: {
    color: theme.colors.foreground,
    fontWeight: theme.fontWeight.medium,
  },
  tabCount: {
    fontSize: 11.5,
    color: theme.colors.foregroundMuted,
  },
  toolBody: {
    flex: 1,
    minHeight: 0,
  },
}));
