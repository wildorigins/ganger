import { router, useGlobalSearchParams, usePathname, type Href } from "expo-router";
import {
  Bot,
  Clock,
  Folder,
  Gauge,
  Kanban,
  Plus,
  Shield,
  ShieldAlert,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react-native";
import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { PressHighlight } from "@/components/ui/press-highlight";
import { useBoard } from "@/board/use-board";
import { useWaitingJobRunner } from "@/board/start-job";
import { useOpenAddProject } from "@/hooks/use-open-add-project";
import { useProjects } from "@/hooks/use-projects";
import { useSchedules } from "@/hooks/use-schedules";
import { UsageSidebarRoot, useOpenSidebarUsage, useUsageSummary } from "@/usage";
import { summarizePinnedUsage } from "@/usage/pinned";
import {
  buildBoardRoute,
  buildConnectionsRoute,
  buildNetworkRoute,
  buildSchedulesRoute,
} from "@/utils/host-routes";
import type { Theme } from "@/styles/theme";
import { useShellHostId } from "@/connections/shell-page";
import { useNetworkSummaryText } from "@/network/egress-panels";

const NAV_ICON_SIZE = 17;

const secondaryIconMapping = (theme: Theme) => ({ color: theme.colors.foregroundSecondary });
const successIconMapping = (theme: Theme) => ({ color: theme.colors.statusDotSuccess });
const warningIconMapping = (theme: Theme) => ({ color: theme.colors.statusDotWarning });

function themed(icon: LucideIcon) {
  return withUnistyles(icon);
}
type ThemedIcon = ReturnType<typeof themed>;
const NavIcons = {
  board: themed(Kanban),
  connections: themed(Bot),
  schedules: themed(Clock),
  usage: themed(Gauge),
  network: themed(Shield),
  project: themed(Folder),
  add: themed(Plus),
};
const ThemedShieldCheck = themed(ShieldCheck);
const ThemedShieldAlert = themed(ShieldAlert);

const SELECTED = { selected: true } as const;

/** Runs before the sidebar navigates, so an overlay sidebar can close first. */
const BeforeNavigateContext = createContext<(() => void) | undefined>(undefined);

function navigateFromSidebar(href: Href, beforeNavigate: (() => void) | undefined) {
  beforeNavigate?.();
  router.navigate(href);
}

function parseJobRoute(pathname: string): { serverId: string; agentId: string } | null {
  const match = /^\/h\/([^/]+)\/job\/([^/]+)/.exec(pathname);
  if (!match) return null;
  return { serverId: decodeURIComponent(match[1]), agentId: decodeURIComponent(match[2]) };
}

interface ShellNavRowProps {
  icon: ThemedIcon;
  label: string;
  href?: Href;
  onPress?: () => void;
  count?: string | number | null;
  active?: boolean;
  quiet?: boolean;
  testID?: string;
}

function ShellNavRow({
  icon: Icon,
  label,
  href,
  onPress,
  count,
  active = false,
  quiet = false,
  testID,
}: ShellNavRowProps) {
  const beforeNavigate = useContext(BeforeNavigateContext);
  const [hovered, setHovered] = useState(false);
  const handleHoverIn = useCallback(() => setHovered(true), []);
  const handleHoverOut = useCallback(() => setHovered(false), []);
  const handlePress = useCallback(() => {
    if (href) navigateFromSidebar(href, beforeNavigate);
    else onPress?.();
  }, [beforeNavigate, href, onPress]);
  return (
    <PressHighlight
      accessibilityRole="link"
      accessibilityState={active ? SELECTED : undefined}
      onPress={handlePress}
      onHoverIn={handleHoverIn}
      onHoverOut={handleHoverOut}
      testID={testID}
      style={[styles.row, (active || hovered) && styles.rowHighlighted]}
    >
      <Icon size={NAV_ICON_SIZE} strokeWidth={2} uniProps={secondaryIconMapping} />
      <Text
        numberOfLines={1}
        style={[styles.rowLabel, active && styles.rowLabelActive, quiet && styles.rowLabelQuiet]}
      >
        {label}
      </Text>
      {count !== null && count !== undefined ? <Text style={styles.rowCount}>{count}</Text> : null}
    </PressHighlight>
  );
}

function NetworkCard() {
  const summary = useNetworkSummaryText(useShellHostId());
  const beforeNavigate = useContext(BeforeNavigateContext);
  const handlePress = useCallback(
    () => navigateFromSidebar(buildNetworkRoute(), beforeNavigate),
    [beforeNavigate],
  );
  return (
    <PressHighlight
      accessibilityRole="link"
      onPress={handlePress}
      style={styles.networkCard}
      testID="shell-network-card"
    >
      {summary.locked ? (
        <ThemedShieldCheck size={18} strokeWidth={2} uniProps={successIconMapping} />
      ) : (
        <ThemedShieldAlert size={18} strokeWidth={2} uniProps={warningIconMapping} />
      )}
      <View style={styles.networkCardText}>
        <Text style={styles.networkCardTitle}>{summary.title}</Text>
        {summary.body ? <Text style={styles.networkCardBody}>{summary.body}</Text> : null}
      </View>
    </PressHighlight>
  );
}

function useSelectedProjectName(agents: ReturnType<typeof useBoard>["agents"]): string | null {
  const pathname = usePathname();
  const params = useGlobalSearchParams<{ project?: string }>();
  return useMemo(() => {
    if (pathname === "/board") return typeof params.project === "string" ? params.project : null;
    const job = parseJobRoute(pathname);
    if (!job) return null;
    const agent = agents.find(
      (entry) => entry.serverId === job.serverId && entry.id === job.agentId,
    );
    return agent?.projectPlacement?.projectName ?? null;
  }, [agents, params.project, pathname]);
}

function SidebarNav() {
  const { t } = useTranslation();
  const pathname = usePathname();
  const board = useBoard();
  // The sidebar stays mounted on every desktop screen, so planned jobs keep starting from here.
  useWaitingJobRunner(board.agents);
  const { projects } = useProjects();
  const { loadState } = useSchedules();
  const openAddProjectFlow = useOpenAddProject();
  const openAddProject = useCallback(() => openAddProjectFlow(), [openAddProjectFlow]);
  const openUsage = useOpenSidebarUsage();
  // Usage meters stay off until the user turns them on; with none on there is no figure to show.
  const usage = summarizePinnedUsage(useUsageSummary());
  const selectedProject = useSelectedProjectName(board.agents);
  const scheduleCount = loadState.status === "loaded" ? loadState.data.length : null;

  return (
    <>
      <ShellNavRow
        icon={NavIcons.board}
        label={t("board.title")}
        href={buildBoardRoute()}
        count={board.jobCount}
        active={pathname === "/board" && !selectedProject}
        testID="shell-nav-board"
      />
      <ShellNavRow
        icon={NavIcons.connections}
        label={t("board.shell.connections")}
        href={buildConnectionsRoute()}
        active={pathname.startsWith("/connections")}
        testID="shell-nav-connections"
      />
      <ShellNavRow
        icon={NavIcons.schedules}
        label={t("board.shell.schedules")}
        href={buildSchedulesRoute()}
        count={scheduleCount}
        active={pathname.startsWith("/schedules")}
        testID="shell-nav-schedules"
      />
      <ShellNavRow
        icon={NavIcons.usage}
        label={t("board.shell.usage")}
        count={usage}
        onPress={openUsage}
        testID="shell-nav-usage"
      />
      <ShellNavRow
        icon={NavIcons.network}
        label={t("board.shell.network")}
        href={buildNetworkRoute()}
        active={pathname.startsWith("/network")}
        testID="shell-nav-network"
      />
      <Text style={styles.sectionLabel}>{t("board.shell.projects")}</Text>
      {projects.map((project) => (
        <ShellNavRow
          key={project.viewKey}
          icon={NavIcons.project}
          label={project.projectCustomName || project.projectName}
          href={buildBoardRoute(project.projectName)}
          count={board.jobCountByProject.get(project.projectName) ?? null}
          active={selectedProject === project.projectName}
        />
      ))}
      <ShellNavRow
        icon={NavIcons.add}
        label={t("board.shell.addProject")}
        quiet
        onPress={openAddProject}
        testID="shell-add-project"
      />
    </>
  );
}

/** The Wild OS sidebar: navigation, projects, and what Ganger lets out. */
export function ShellSidebar({ onBeforeNavigate }: { onBeforeNavigate?: () => void }) {
  return (
    <BeforeNavigateContext.Provider value={onBeforeNavigate}>
      <UsageSidebarRoot>
        <View style={styles.container}>
          <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
            <SidebarNav />
          </ScrollView>
          <NetworkCard />
        </View>
      </UsageSidebarRoot>
    </BeforeNavigateContext.Provider>
  );
}

const styles = StyleSheet.create((theme) => ({
  container: {
    flex: 1,
    minHeight: 0,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingTop: theme.spacing[1.5],
    gap: 2,
  },
  row: {
    height: 34,
    marginHorizontal: 10,
    paddingHorizontal: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 11,
    borderRadius: theme.borderRadius.lg,
  },
  rowHighlighted: {
    backgroundColor: theme.colors.interactionHighlight,
  },
  rowLabel: {
    flex: 1,
    minWidth: 0,
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.normal,
    color: theme.colors.foreground,
  },
  rowLabelActive: {
    fontWeight: theme.fontWeight.medium,
  },
  rowLabelQuiet: {
    fontSize: 13.5,
    color: theme.colors.foregroundSecondary,
  },
  rowCount: {
    fontSize: 12.5,
    color: theme.colors.foregroundMuted,
    fontVariant: ["tabular-nums"],
  },
  sectionLabel: {
    paddingTop: theme.spacing[4],
    paddingHorizontal: 20,
    paddingBottom: theme.spacing[1.5],
    fontSize: 11.5,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foregroundMuted,
  },
  networkCard: {
    margin: theme.spacing[3.5],
    paddingVertical: 13,
    paddingHorizontal: theme.spacing[3.5],
    borderRadius: theme.borderRadius.xl,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface2,
    flexDirection: "row",
    gap: 10,
  },
  networkCardText: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  networkCardTitle: {
    fontSize: 13,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
  },
  networkCardBody: {
    fontSize: theme.fontSize.sm,
    lineHeight: 17,
    color: theme.colors.foregroundSecondary,
  },
}));
