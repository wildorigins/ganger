import { router } from "expo-router";
import {
  ChevronLeft,
  ExternalLink,
  FileText,
  GitBranch,
  GitCompare,
  Globe,
  MessageSquare,
  Square,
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
import { Button } from "@/components/ui/button";
import { CompactHeader } from "@/components/headers/compact-header";
import { useIsCompactFormFactor } from "@/constants/layout";
import { PressHighlight } from "@/components/ui/press-highlight";
import { getIsElectron } from "@/constants/platform";
import { useToast } from "@/contexts/toast-api-context";
import { ToneDot, WorkingRing } from "@/board/board-card";
import { boardColumnForAgent, formatElapsed, PLAN_LABELS, readPart } from "@/board/board-model";
import { useBoardClock } from "@/board/use-board";
import { useBrowserStore } from "@/desktop/browser/store";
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
import { useSessionStore, type Agent } from "@/stores/session-store";
import { useWorkspace } from "@/stores/session-store-hooks";
import { navigateToWorkspace } from "@/stores/navigation-active-workspace-store";
import { openDesktopTarget, useDesktopOpenTargets } from "@/workspace/desktop-open-targets";
import { buildWorkspaceTabPersistenceKey, type WorkspaceTabTarget } from "@/workspace-tabs/model";
import { buildBoardRoute, buildHostReviewRoute } from "@/utils/host-routes";
import type { Theme } from "@/styles/theme";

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

const ThemedBranch = withUnistyles(GitBranch);
const mutedIconMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const secondaryIconMapping = (theme: Theme) => ({ color: theme.colors.foregroundSecondary });
const foregroundIconMapping = (theme: Theme) => ({ color: theme.colors.foreground });
const TAB_ICONS = new Map(
  COMPACT_JOB_TABS.map((tab) => [tab.id, withUnistyles(tab.icon)] as const),
);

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
function previewUrlFor(scripts: { port: number | null }[] | undefined): string {
  const port = scripts?.find((script) => script.port)?.port;
  return port ? `http://localhost:${port}` : "about:blank";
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

function JobTabButton({
  tab,
  active,
  onSelect,
  showIcon,
}: {
  tab: JobTabEntry;
  showIcon: boolean;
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
      style={[styles.tab, active && styles.tabActive]}
      testID={`job-tab-${tab.id}`}
    >
      {Icon && showIcon ? (
        <Icon
          size={15}
          strokeWidth={2}
          uniProps={active ? foregroundIconMapping : secondaryIconMapping}
        />
      ) : null}
      <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>{t(tab.label)}</Text>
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

function JobHeader({
  agent,
  projectName,
  workspaceDirectory,
  onOpenTerminal,
  compact,
}: {
  agent: Agent;
  projectName: string | null;
  workspaceDirectory: string | null;
  onOpenTerminal: () => void;
  compact: boolean;
}) {
  const now = useBoardClock();
  const client = useHostRuntimeClient(agent.serverId);
  const openFolder = useOpenFolder(workspaceDirectory);
  const state = boardColumnForAgent({
    ...agent,
    pendingPermissionCount: agent.pendingPermissions.length,
    serverLabel: "",
  });
  const elapsed = formatElapsed(state.since, now);
  const part = readPart(agent.labels);
  const planTitle = agent.labels[PLAN_LABELS.planTitle];
  const branch = agent.projectPlacement?.checkout.currentBranch ?? null;
  const { t } = useTranslation();
  const partValues = part ? { index: part.index, total: part.total, plan: planTitle ?? "" } : null;
  const partText = partValues
    ? t(planTitle ? "board.job.partOfPlan" : "board.job.partOf", partValues)
    : null;
  const meta = [projectName, partText].filter(Boolean);
  const goBack = useCallback(() => router.navigate(buildBoardRoute()), []);
  const openReview = useCallback(
    () => router.navigate(buildHostReviewRoute(agent.serverId, agent.id)),
    [agent.id, agent.serverId],
  );
  const stop = useCallback(() => void client?.cancelAgent(agent.id), [agent.id, client]);
  const title = agent.title?.trim() || t("board.newJob");
  const statusText = t(state.status.key, state.status.values);
  const statusLine = elapsed ? `${statusText} · ${t(elapsed.key, elapsed.values)}` : statusText;

  if (compact) {
    return (
      <>
        <CompactHeader navigation="back" onBack={goBack} title={title} />
        <View style={styles.compactMeta}>
          {state.tone === "running" ? <WorkingRing /> : <ToneDot tone={state.tone} />}
          <Text numberOfLines={1} style={styles.meta}>
            {[statusLine, ...meta].join(" · ")}
          </Text>
          {state.column === "working" ? (
            <Button variant="outline" size="sm" leftIcon={Square} onPress={stop}>
              {t("board.job.stop")}
            </Button>
          ) : null}
        </View>
      </>
    );
  }

  return (
    <View style={styles.header}>
      <Button
        variant="ghost"
        size="sm"
        leftIcon={ChevronLeft}
        accessibilityLabel={t("board.job.back")}
        onPress={goBack}
      />
      <View style={styles.headerText}>
        <View style={styles.titleRow}>
          <Text numberOfLines={1} style={styles.title}>
            {title}
          </Text>
          <View style={styles.status}>
            {state.tone === "running" ? <WorkingRing /> : <ToneDot tone={state.tone} />}
            <Text style={styles.statusText}>{statusLine}</Text>
          </View>
        </View>
        <View style={styles.metaRow}>
          <Text numberOfLines={1} style={styles.meta}>
            {meta.join(" · ")}
          </Text>
          {branch ? (
            <>
              {meta.length > 0 ? <Text style={styles.meta}>·</Text> : null}
              <ThemedBranch size={13} uniProps={mutedIconMapping} />
              <Text numberOfLines={1} style={styles.branch}>
                {branch}
              </Text>
            </>
          ) : null}
        </View>
      </View>
      <View style={styles.actions}>
        {openFolder ? (
          <Button variant="outline" size="sm" leftIcon={ExternalLink} onPress={openFolder}>
            {t("board.job.openFolder")}
          </Button>
        ) : null}
        <Button variant="outline" size="sm" leftIcon={SquareTerminal} onPress={onOpenTerminal}>
          {t("board.job.openTerminal")}
        </Button>
        {state.column === "working" ? (
          <Button variant="outline" size="sm" leftIcon={Square} onPress={stop}>
            {t("board.job.stop")}
          </Button>
        ) : null}
        {state.column === "review" ? (
          <Button variant="default" size="sm" leftIcon={GitCompare} onPress={openReview}>
            {t("review.job.reviewChanges")}
          </Button>
        ) : null}
      </View>
    </View>
  );
}

/** Opens the job's first terminal, making one when the workspace has none. */
function useJobTerminal(input: {
  serverId: string;
  workspaceId: string | null;
  directory: string | null;
  wanted: boolean;
}): string | null {
  const client = useHostRuntimeClient(input.serverId);
  const [terminalId, setTerminalId] = useState<string | null>(null);
  useEffect(() => {
    if (!input.wanted || terminalId || !client || !input.directory || !input.workspaceId) return;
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
  }, [client, input.directory, input.wanted, input.workspaceId, terminalId]);
  return terminalId;
}

function usePreviewBrowser(scripts: { port: number | null }[] | undefined, wanted: boolean) {
  const createBrowser = useBrowserStore((state) => state.createBrowser);
  const [browserId, setBrowserId] = useState<string | null>(null);
  useEffect(() => {
    if (!wanted || browserId) return;
    setBrowserId(createBrowser({ initialUrl: previewUrlFor(scripts) }));
  }, [browserId, createBrowser, scripts, wanted]);
  return browserId;
}

function JobTools({
  serverId,
  workspaceId,
  directory,
  scripts,
  agentId,
  tabs,
  tab,
  onSelectTab,
}: {
  serverId: string;
  workspaceId: string;
  directory: string | null;
  scripts: { port: number | null }[] | undefined;
  agentId: string;
  tabs: readonly JobTabEntry[];
  tab: JobTab;
  onSelectTab: (tab: JobTab) => void;
}) {
  const terminalId = useJobTerminal({
    serverId,
    workspaceId,
    directory,
    wanted: tab === "terminal",
  });
  const browserId = usePreviewBrowser(scripts, tab === "preview");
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
    if (tab === "preview") return browserId ? { kind: "browser", browserId } : null;
    if (tab === "changes") return { kind: "working_diff" };
    if (tab === "terminal") return terminalId ? { kind: "terminal", terminalId } : null;
    return { kind: "files" };
  }, [agentId, browserId, tab, terminalId]);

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
          />
        ))}
      </View>
      <View style={styles.toolBody}>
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
    </View>
  );
}

/** The chat has its own column on wide screens, so only a phone opens on it or lists it as a tab. */
function resolveJobTab(picked: JobTab | null, isCompact: boolean): JobTab {
  if (isCompact) return picked ?? "chat";
  return picked && picked !== "chat" ? picked : "preview";
}

export function JobScreen({ serverId, agentId }: { serverId: string; agentId: string }) {
  ensurePanelsRegistered();
  const { t } = useTranslation();
  const agent = useJobAgent(serverId, agentId);
  useViewedJobTimeline(serverId, agentId);
  const workspace = useWorkspace(serverId, agent?.workspaceId ?? null);
  const isCompact = useIsCompactFormFactor();
  const [pickedTab, setTab] = useState<JobTab | null>(null);
  const tab = resolveJobTab(pickedTab, isCompact);
  const openTerminal = useCallback(() => setTab("terminal"), []);
  const chatTarget = useMemo<WorkspaceTabTarget>(() => ({ kind: "agent", agentId }), [agentId]);
  const openChatTab = useCallback(
    (target: WorkspaceTabTarget) => {
      if (agent?.workspaceId)
        navigateToWorkspace({ serverId, workspaceId: agent.workspaceId, target });
    },
    [agent?.workspaceId, serverId],
  );

  if (!agent || !agent.workspaceId) {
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
        workspaceDirectory={workspace?.workspaceDirectory ?? null}
        onOpenTerminal={openTerminal}
        compact={isCompact}
      />
      <JobPaneProviders serverId={serverId} workspaceId={agent.workspaceId} onOpenTab={openChatTab}>
        <View style={styles.body}>
          {isCompact ? null : (
            <View style={styles.chat}>
              <JobPanel
                serverId={serverId}
                workspaceId={agent.workspaceId}
                target={chatTarget}
                interactive
                onOpenTab={openChatTab}
              />
            </View>
          )}
          <JobTools
            serverId={serverId}
            workspaceId={agent.workspaceId}
            directory={workspace?.workspaceDirectory ?? null}
            scripts={workspace?.scripts}
            agentId={agentId}
            tabs={isCompact ? COMPACT_JOB_TABS : JOB_TABS}
            tab={tab}
            onSelectTab={setTab}
          />
        </View>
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
  header: {
    height: 72,
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingLeft: theme.spacing[4],
    paddingRight: theme.spacing[6],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  headerText: {
    flex: 1,
    minWidth: 0,
    gap: theme.spacing[1],
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
  },
  title: {
    flexShrink: 1,
    fontSize: theme.fontSize.xl,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  status: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  statusText: {
    fontSize: 12.5,
    color: theme.colors.foregroundSecondary,
  },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minWidth: 0,
  },
  meta: {
    flexShrink: 1,
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
  },
  branch: {
    flexShrink: 1,
    fontSize: theme.fontSize.sm,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foregroundMuted,
  },
  compactMeta: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingHorizontal: theme.spacing[4],
    paddingBottom: theme.spacing[2],
    minHeight: 36,
  },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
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
  tools: {
    flex: 1,
    minWidth: 0,
  },
  tabs: {
    height: 40,
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "stretch",
    gap: theme.spacing[1],
    paddingHorizontal: theme.spacing[3],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  tab: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingHorizontal: 10,
    borderBottomWidth: 2,
    borderBottomColor: "transparent",
  },
  tabActive: {
    borderBottomColor: theme.colors.accent,
  },
  tabLabel: {
    fontSize: 13,
    color: theme.colors.foregroundSecondary,
  },
  tabLabelActive: {
    color: theme.colors.foreground,
    fontWeight: theme.fontWeight.medium,
  },
  toolBody: {
    flex: 1,
    minHeight: 0,
  },
}));
