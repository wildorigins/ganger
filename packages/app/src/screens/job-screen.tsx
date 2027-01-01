import { router } from "expo-router";
import {
  FileText,
  GitCompare,
  Globe,
  MessageSquare,
  SquareTerminal,
  type LucideIcon,
} from "lucide-react-native";
import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Text, View, type LayoutChangeEvent } from "react-native";
import { useTranslation } from "react-i18next";
import { useSlidingHighlight } from "@/motion/slide";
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
import {
  getHostRuntimeStore,
  useHostRuntimeClient,
  useHostRuntimeIsConnected,
} from "@/runtime/host-runtime";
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
import { PLAN_LABELS } from "@ganger/protocol/board";
import { readProjectCheckResults, type ReviewCheck } from "@ganger/protocol/job-review";
import { JobChat, useJobStreamItems } from "@/board/job-chat";
import { JobChecksBar } from "@/board/job-checks";
import { JobDetailsPanel } from "@/board/job-details";
import { OpenInTerminalBar, useChatTerminalId } from "@/panels/open-in-terminal";
import { isChatAgent } from "@ganger/protocol/agent-labels";
import { ChatHeader } from "@/board/chat-header";
import { toErrorMessage } from "@/utils/error-messages";
import { JobHeader, useAttemptGroup, useRequestedJobView, type JobView } from "@/board/job-header";
import { JobPreview } from "@/board/job-preview";
import { useJobPreviewUrl } from "@/project-setup/use-job-preview";
import { countEditedFiles, readJobChecks, type JobChecks } from "@/board/job-timeline";
import { formatClock } from "@/board/job-usage";
import { useFollowMovedJob } from "@/sharing/follow-job";
import { useBoardClock } from "@/board/use-board";
import { useStopJobShortcut } from "@/board/job-shortcuts";
import { useJobRoles } from "@/board/use-job-roles";
import { useJobState } from "@/board/use-job-state";
import { agentNameFor } from "@ganger/protocol/agent-names";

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

export interface JobScreenPlace {
  /** On screen, rather than kept ready behind another tab. */
  shown: boolean;
  /** The side of a split that the keyboard goes to. */
  focused: boolean;
}

const WHOLE_SCREEN: JobScreenPlace = { shown: true, focused: true };
const PlaceContext = createContext(WHOLE_SCREEN);
export const JobScreenPlaceProvider = PlaceContext.Provider;

function useJobAgent(serverId: string, agentId: string): Agent | null {
  return useSessionStore((state) => state.sessions[serverId]?.agents.get(agentId) ?? null);
}

/**
 * Tells the host this job's chat is on screen, as the workspace screen does for its tabs, so its
 * timeline catches up and stays live.
 */
function useViewedJobTimeline(serverId: string, agentId: string, shown: boolean): void {
  const viewedTimelineSync = useSessionStore(
    (state) => state.sessions[serverId]?.viewedTimelineSync ?? null,
  );
  useEffect(() => {
    if (!shown) return;
    void getHostRuntimeStore()
      .prepareAgentTimeline(serverId, agentId)
      .catch(() => undefined);
  }, [agentId, serverId, shown]);
  useLayoutEffect(() => {
    if (!viewedTimelineSync || !shown) return;
    const key = `job:${agentId}`;
    viewedTimelineSync.replaceVisibleAgentIds(key, [agentId]);
    return () => viewedTimelineSync.replaceVisibleAgentIds(key, []);
  }, [agentId, shown, viewedTimelineSync]);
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
  onRetarget?: (target: WorkspaceTabTarget) => void;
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
    onRetargetCurrentTab: input.onRetarget ?? input.onOpenTab,
    onSetCurrentTabState: () => undefined,
    onOpenWorkspaceFile: () => input.onOpenTab({ kind: "files" }),
    onOpenImportSheet: () => undefined,
  });
}

/** The workspace contexts the panes expect, which the workspace screen gives its own tabs. */
export function JobPaneProviders({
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
  const { shown } = useContext(PlaceContext);
  const workspaceKey =
    buildWorkspaceTabPersistenceKey({ serverId, workspaceId }) ?? `${serverId}:${workspaceId}`;
  const sheetPaneHost = useMemo<SheetPaneHost>(
    () => ({
      workspaceKey,
      serverId,
      workspaceId,
      isWorkspaceFocused: shown,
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
    [onOpenTab, serverId, shown, workspaceId, workspaceKey],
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
export const JobPanel = memo(function JobPanel({
  serverId,
  workspaceId,
  target,
  tabId: ownTabId,
  onOpenTab,
  onRetarget,
}: {
  serverId: string;
  workspaceId: string;
  target: WorkspaceTabTarget;
  /** Keeps what the panel saves, such as a draft, under a name of its own. */
  tabId?: string;
  onOpenTab: (target: WorkspaceTabTarget) => void;
  onRetarget?: (target: WorkspaceTabTarget) => void;
}) {
  const { shown, focused } = useContext(PlaceContext);
  const tab = useMemo<WorkspaceTabDescriptor>(() => {
    const tabId = ownTabId ?? `job:${JSON.stringify(target)}`;
    return { key: tabId, tabId, kind: target.kind, target };
  }, [ownTabId, target]);
  const content = useMemo(
    () =>
      buildJobPaneContent({
        serverId,
        workspaceId,
        tab,
        host: "main",
        onOpenTab,
        onRetarget,
        onCloseCurrentTab: () => undefined,
      }),
    [onOpenTab, onRetarget, serverId, tab, workspaceId],
  );
  return (
    <WorkspacePaneContent content={content} isWorkspaceFocused={shown} isPaneFocused={focused} />
  );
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
  const { shown, focused } = useContext(PlaceContext);
  const focus = useMemo(
    () => createPaneFocusContextValue({ isWorkspaceFocused: shown, isPaneFocused: focused }),
    [focused, shown],
  );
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
      <PaneFocusProvider value={focus}>
        <ComposerEditingScope tabId={tabId} targetKey={agentId}>
          {children}
        </ComposerEditingScope>
      </PaneFocusProvider>
    </PaneProvider>
  );
}

function JobTabButton({
  slideGroup,
  tab,
  active,
  onSelect,
  showIcon,
  count,
}: {
  slideGroup: string;
  tab: JobTabEntry;
  showIcon: boolean;
  count: number | null;
  active: boolean;
  onSelect: (tab: JobTab) => void;
}) {
  const { t } = useTranslation();
  const Icon = TAB_ICONS.get(tab.id);
  const select = useCallback(() => onSelect(tab.id), [onSelect, tab.id]);
  const underline = useRef<View>(null);
  useSlidingHighlight(underline, { group: slideGroup, active, axis: "x" });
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
      <View ref={underline} style={[styles.tabUnderline, active && styles.tabUnderlineActive]} />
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
  children,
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
  /** The chat for the chat tab. Without it, a phone gets the whole agent panel. */
  children?: ReactNode;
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
  const hasOwnChat = Boolean(children);
  const slideGroup = useId();
  const connected = useHostRuntimeIsConnected(serverId);
  const target = useMemo<WorkspaceTabTarget | null>(() => {
    if (tab === "chat") return hasOwnChat ? null : { kind: "agent", agentId };
    if (tab === "changes") return { kind: "working_diff" };
    if (tab === "terminal") return terminalId ? { kind: "terminal", terminalId } : null;
    if (tab === "files") return { kind: "files" };
    return null;
  }, [agentId, hasOwnChat, tab, terminalId]);

  return (
    <View style={styles.tools}>
      <View style={styles.tabs} accessibilityRole="tablist">
        {tabs.map((entry) => (
          <JobTabButton
            key={entry.id}
            slideGroup={slideGroup}
            tab={entry}
            active={entry.id === tab}
            onSelect={onSelectTab}
            showIcon={tabs.length === JOB_TABS.length}
            count={entry.id === "changes" && changedFiles > 0 ? changedFiles : null}
          />
        ))}
      </View>
      <View style={styles.toolBody}>
        {tab === "chat" ? children : null}
        {tab === "preview" ? <JobPreview initialUrl={previewUrl} /> : null}
        {target ? (
          <JobPanel
            key={JSON.stringify(target)}
            serverId={serverId}
            workspaceId={workspaceId}
            target={target}
            onOpenTab={openTab}
          />
        ) : null}
      </View>
      {showChecks ? (
        <JobChecksBar
          checks={checks}
          projectChecks={projectChecks}
          reviewerLabel={reviewerLabel}
          connected={connected}
        />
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
  const [view, setView] = useState<JobView>("work");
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

/** Below this the chat and the preview take turns, as they do on a phone. */
const TWO_COLUMN_WIDTH = 720;

/** Whether this job has too little room for two columns, on a phone or in half a split window. */
function useStacked() {
  const isCompact = useIsCompactFormFactor();
  const [narrow, setNarrow] = useState(false);
  const measure = useCallback((event: LayoutChangeEvent) => {
    const { width } = event.nativeEvent.layout;
    // A tab kept behind another has no size, and keeps the shape it had.
    if (width > 0) setNarrow(width < TWO_COLUMN_WIDTH);
  }, []);
  return { isCompact, stacked: isCompact || narrow, measure };
}

function usePreviewUrl(
  agent: Agent,
  workspace: WorkspaceDescriptor | null,
  serverPort: JobChecks["serverPort"],
  wanted: boolean,
): string | null {
  // Starts the project's run command on a free port, as Project setup describes.
  const appUrl = useJobPreviewUrl({
    serverId: agent.serverId,
    workspaceId: agent.workspaceId ?? null,
    scripts: workspace?.scripts,
    wanted,
  });
  return (
    appUrl ??
    previewUrlFor(workspace?.scripts) ??
    (serverPort ? `http://localhost:${serverPort}` : null)
  );
}

function JobBody({
  agent,
  workspaceId,
  workspace,
  view,
  stacked,
  tab,
  onSelectTab,
  onOpenTab,
}: {
  agent: Agent;
  workspaceId: string;
  workspace: WorkspaceDescriptor | null;
  view: JobView;
  stacked: boolean;
  tab: JobTab;
  onSelectTab: (tab: JobTab) => void;
  onOpenTab: (target: WorkspaceTabTarget) => void;
}) {
  const isCompact = useIsCompactFormFactor();
  const items = useJobStreamItems(agent.serverId, agent.id);
  const checks = useMemo(() => readJobChecks(items), [items]);
  const changedFiles = useMemo(() => countEditedFiles(items), [items]);
  const providerLabel = useProviderLabel(agent.serverId);
  const actions = useJobActions(agent, workspace);
  const now = useBoardClock();
  const details = view === "details" && !stacked;
  const previewUrl = usePreviewUrl(agent, workspace, checks.serverPort, !isCompact);
  const chat = isCompact ? null : (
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
        wide={details || stacked}
        permissions={actions.jobState.state?.permissions ?? null}
        onAlwaysAllow={actions.alwaysAllow}
      />
    </JobChatPane>
  );
  return (
    <View style={styles.body}>
      {stacked ? null : <View style={details ? styles.chatWide : styles.chat}>{chat}</View>}
      {details ? (
        <JobDetailsPanel
          serverId={agent.serverId}
          agentId={agent.id}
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
          tabs={stacked ? COMPACT_JOB_TABS : JOB_TABS}
          tab={tab}
          onSelectTab={onSelectTab}
          previewUrl={previewUrl}
          changedFiles={changedFiles}
          checks={checks}
          projectChecks={readProjectCheckResults(agent.labels)}
          reviewerLabel={providerLabel(agent.labels[PLAN_LABELS.reviewer])}
          showChecks={!stacked}
        >
          {stacked ? chat : null}
        </JobTools>
      )}
    </View>
  );
}

// The card only offers "always" for a job's own levels, which a chat does not have.
async function offersNoAlways() {}

/** A chat fills the screen, or gives it to the terminal while it is open in one. */
function ChatBody({
  agent,
  workspaceId,
  onOpenTab,
}: {
  agent: Agent;
  workspaceId: string;
  onOpenTab: (target: WorkspaceTabTarget) => void;
}) {
  const providerLabel = useProviderLabel(agent.serverId);
  const terminalId = useChatTerminalId(agent.serverId, agent.id);
  const terminal = useMemo<WorkspaceTabTarget | null>(
    () => (terminalId ? { kind: "terminal", terminalId } : null),
    [terminalId],
  );
  if (terminal) {
    return (
      <View style={styles.tools}>
        <View style={styles.toolBody}>
          <JobPanel
            key={terminalId}
            serverId={agent.serverId}
            workspaceId={workspaceId}
            target={terminal}
            onOpenTab={onOpenTab}
          />
        </View>
        <OpenInTerminalBar serverId={agent.serverId} agentId={agent.id} />
      </View>
    );
  }
  return (
    <View style={styles.chatWide}>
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
          wide
          permissions={null}
          onAlwaysAllow={offersNoAlways}
        />
      </JobChatPane>
    </View>
  );
}

/** One chat or job. A tab says where it stands; on its own it has the whole screen. */
export function JobScreen({
  serverId,
  agentId,
  place = WHOLE_SCREEN,
}: {
  serverId: string;
  agentId: string;
  place?: JobScreenPlace;
}) {
  return (
    <PlaceContext value={place}>
      <JobScreenContent serverId={serverId} agentId={agentId} />
    </PlaceContext>
  );
}

function JobScreenContent({ serverId, agentId }: { serverId: string; agentId: string }) {
  const { shown, focused } = useContext(PlaceContext);
  ensurePanelsRegistered();
  const { t } = useTranslation();
  const agent = useJobAgent(serverId, agentId);
  useFollowMovedJob(serverId, agentId, shown);
  useViewedJobTimeline(serverId, agentId, shown);
  const workspace = useWorkspace(serverId, agent?.workspaceId ?? null);
  const { isCompact, stacked, measure } = useStacked();
  const [pickedTab, setTab] = useState<JobTab | null>(null);
  const { view, setView, toggleView } = useJobView(agentId);
  const tab = resolveJobTab(pickedTab, stacked);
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
  // The tab's menu and a restart open the chat in a terminal too, not only the header's button.
  const chatTerminalId = useChatTerminalId(serverId, agentId);
  useEffect(() => {
    if (!chatTerminalId) return;
    setView("work");
    setTab("terminal");
  }, [chatTerminalId, setView]);
  const openFolder = useOpenFolder(workspace?.workspaceDirectory ?? null);
  const actions = useJobActions(agent, workspace);
  const stopClient = useHostRuntimeClient(serverId);
  const stop = useCallback(() => void stopClient?.cancelAgent(agentId), [agentId, stopClient]);
  useStopJobShortcut(agentId, focused && agent?.status === "running", stop);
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

  const projectName = agent.projectPlacement?.projectName ?? workspace?.projectDisplayName ?? null;
  if (isChatAgent(agent.labels)) {
    return (
      <View style={styles.screen} testID="chat-screen">
        <ChatHeader
          agent={agent}
          projectName={projectName}
          compact={isCompact}
          onOpenTerminal={canMoveToTerminal ? openTerminal : null}
        />
        <JobPaneProviders
          serverId={serverId}
          workspaceId={agent.workspaceId}
          onOpenTab={openChatTab}
        >
          <ChatBody agent={agent} workspaceId={agent.workspaceId} onOpenTab={openChatTab} />
        </JobPaneProviders>
      </View>
    );
  }

  return (
    // The key keeps this from reusing the loading view's element: on the web a view that gets its
    // onLayout after it was mounted is never measured.
    <View key="job" style={styles.screen} testID="job-screen" onLayout={measure}>
      <JobHeader
        agent={agent}
        projectName={projectName}
        view={view}
        compact={isCompact}
        narrow={stacked}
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
          stacked={stacked}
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
  },
  tabUnderlineActive: {
    backgroundColor: theme.colors.accent,
  },
  tabLabel: {
    fontSize: 13 * theme.textScale,
    color: theme.colors.foregroundSecondary,
  },
  tabLabelActive: {
    color: theme.colors.foreground,
    fontWeight: theme.fontWeight.medium,
  },
  tabCount: {
    fontSize: 11.5 * theme.textScale,
    color: theme.colors.foregroundMuted,
  },
  toolBody: {
    flex: 1,
    minHeight: 0,
  },
}));
