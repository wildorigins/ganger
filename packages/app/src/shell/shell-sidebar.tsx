import { useLook } from "@/appearance/look-context";
import { router, useGlobalSearchParams, usePathname, type Href } from "expo-router";
import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import { PressHighlight } from "@/components/ui/press-highlight";
import { Roll } from "@/motion/roll";
import { useSlidingHighlight } from "@/motion/slide";
import { useBoard } from "@/board/use-board";
import { useHostJobQueue } from "@/board/job-queue";
import { useHosts } from "@/runtime/host-runtime";
import { useWaitingJobRunner } from "@/board/start-job";
import { useOpenAddProject } from "@/hooks/use-open-add-project";
import { useProjects } from "@/hooks/use-projects";
import { useSchedules } from "@/hooks/use-schedules";
import { summarizeEgress } from "@/network/egress-view";
import { useEgress } from "@/network/use-egress";
import { useTemplateCount } from "@/screens/templates-screen";
import { projectNameFromSetupPath } from "@/project-setup/routes";
import { linkedPcs, type LinkedPc } from "@/sharing/sharing-model";
import { useSharing } from "@/sharing/use-sharing";
import { buildBoardRoute, buildPcBoardRoute, buildSchedulesRoute } from "@/utils/host-routes";
import { useShellHostId } from "@/connections/shell-page";
import { WEIGHT_MEDIUM, WEIGHT_REGULAR, WEIGHT_SEMIBOLD } from "@/shell/frame-type";
import {
  buildGangerSettingsRoute,
  GANGER_SETTINGS_ICONS,
  GANGER_SETTINGS_LABEL_KEYS,
  GANGER_SETTINGS_SECTIONS,
  gangerSettingsSectionFromPath,
} from "@/shell/settings-sections";
import {
  isSettingsPath,
  useSettingsReturnStore,
  useTrackSettingsReturn,
} from "@/shell/settings-return";
import { ToneIcon, type ShellIconName } from "@/shell/shell-icons";
import { isChatAgent } from "@ganger/protocol/agent-labels";
import { JOB_LABELS } from "@ganger/protocol/jobs";
import { parseTabRoute } from "@/shell/tabs/routes";

const NAV_ICON_SIZE = 17;

const SELECTED = { selected: true } as const;

export const CHATS_ROUTE = "/chats" as Href;
export const JOBS_ROUTE = "/jobs" as Href;
export const TEMPLATES_ROUTE = "/templates" as Href;

/** Runs before the sidebar navigates, so an overlay sidebar can close first. */
const BeforeNavigateContext = createContext<(() => void) | undefined>(undefined);

function navigateFromSidebar(href: Href, beforeNavigate: (() => void) | undefined) {
  beforeNavigate?.();
  router.navigate(href);
}

/** The job a screen shows: the job itself, its Review, or the comparison of its two attempts. */
function parseJobRoute(
  pathname: string,
): { serverId: string; agentId: string } | { serverId: string; attemptGroup: string } | null {
  const job = /^\/h\/([^/]+)\/(?:job|review)\/([^/]+)/.exec(pathname);
  if (job) return { serverId: decodeURIComponent(job[1]), agentId: decodeURIComponent(job[2]) };
  const compare = /^\/h\/([^/]+)\/compare\/([^/]+)/.exec(pathname);
  if (compare) {
    return {
      serverId: decodeURIComponent(compare[1]),
      attemptGroup: decodeURIComponent(compare[2]),
    };
  }
  return null;
}

interface ShellNavRowProps {
  icon: ShellIconName;
  label: string;
  href?: Href;
  onPress?: () => void;
  count?: string | number | null;
  /** A second line under the name. */
  detail?: string;
  active?: boolean;
  quiet?: boolean;
  /** Whether the PC the row stands for is on. */
  online?: boolean;
  /** A name someone chose, which the Terminal look leaves as it was typed. */
  keepsCase?: boolean;
  testID?: string;
}

function RowMark({ icon, active }: { icon: ShellIconName; active: boolean }) {
  if (useLook() !== "terminal") return <ToneIcon name={icon} size={NAV_ICON_SIZE} />;
  return (
    <Text selectable={false} style={styles.pointer} aria-hidden>
      {active ? "▸" : ""}
    </Text>
  );
}

function RowLabel({
  label,
  detail,
  active,
  quiet,
  keepsCase,
}: Pick<ShellNavRowProps, "label" | "detail" | "active" | "quiet" | "keepsCase">) {
  const terminal = useLook() === "terminal";
  const name = (
    <Text
      numberOfLines={1}
      style={[
        styles.rowLabel,
        detail !== undefined && styles.rowLabelAbove,
        active && styles.rowLabelActive,
        quiet && styles.rowLabelQuiet,
        terminal && styles.rowLabelTerminal,
        terminal && active && styles.rowLabelTerminalActive,
        terminal && keepsCase && styles.rowLabelKept,
      ]}
    >
      {label}
    </Text>
  );
  if (detail === undefined) return name;
  return (
    <View style={styles.rowLines}>
      {name}
      <Text numberOfLines={1} style={styles.rowDetail}>
        {detail}
      </Text>
    </View>
  );
}

function ShellNavRow({
  icon,
  label,
  href,
  onPress,
  count,
  active = false,
  quiet = false,
  keepsCase = false,
  detail,
  online,
  testID,
}: ShellNavRowProps) {
  const terminal = useLook() === "terminal";
  const beforeNavigate = useContext(BeforeNavigateContext);
  const [hovered, setHovered] = useState(false);
  const handleHoverIn = useCallback(() => setHovered(true), []);
  const handleHoverOut = useCallback(() => setHovered(false), []);
  const handlePress = useCallback(() => {
    if (href) navigateFromSidebar(href, beforeNavigate);
    else onPress?.();
  }, [beforeNavigate, href, onPress]);
  const row = useRef<View>(null);
  useSlidingHighlight(row, { group: "rail", active, axis: "y" });
  return (
    <PressHighlight
      ref={row}
      accessibilityRole="link"
      accessibilityState={active ? SELECTED : undefined}
      onPress={handlePress}
      onHoverIn={handleHoverIn}
      onHoverOut={handleHoverOut}
      testID={testID}
      style={[
        styles.row,
        terminal && styles.rowTerminal,
        detail !== undefined && styles.rowTall,
        hovered && styles.rowHovered,
        active && styles.rowSelected,
      ]}
    >
      <RowMark icon={icon} active={active} />
      <RowLabel label={label} detail={detail} active={active} quiet={quiet} keepsCase={keepsCase} />
      {online === undefined ? null : (
        <View style={[styles.pcDot, online ? styles.pcDotOn : styles.pcDotOff]} />
      )}
      {count !== null && count !== undefined ? (
        <Text style={styles.rowCount}>
          <Roll text={String(count)} />
        </Text>
      ) : null}
    </PressHighlight>
  );
}

/** "Network locked, 3 blocked": one line that opens Settings > Network. */
function NetworkStatusLine() {
  const terminal = useLook() === "terminal";
  const { t } = useTranslation();
  const { egress } = useEgress(useShellHostId() ?? "");
  const beforeNavigate = useContext(BeforeNavigateContext);
  const [hovered, setHovered] = useState(false);
  const handleHoverIn = useCallback(() => setHovered(true), []);
  const handleHoverOut = useCallback(() => setHovered(false), []);
  const handlePress = useCallback(
    () => navigateFromSidebar(buildGangerSettingsRoute("network"), beforeNavigate),
    [beforeNavigate],
  );
  const summary = egress ? summarizeEgress(egress) : null;
  const locked = summary?.kind === "locked";
  let label = t("shell.rail.network");
  if (summary) {
    const lockedKey = terminal ? "shell.rail.networkLockedShort" : "shell.rail.networkLocked";
    label = t(locked ? lockedKey : "shell.rail.networkOpen", {
      blocked: summary.blockedToday,
    });
  }
  return (
    <PressHighlight
      accessibilityRole="link"
      onPress={handlePress}
      onHoverIn={handleHoverIn}
      onHoverOut={handleHoverOut}
      style={[
        styles.networkLine,
        terminal && styles.networkLineTerminal,
        hovered && styles.rowHovered,
      ]}
      testID="shell-network-status"
    >
      {terminal ? (
        <View style={[styles.networkSquare, !locked && styles.networkSquareOpen]} />
      ) : (
        <ToneIcon
          name={locked ? "shieldCheck" : "shieldAlert"}
          size={16}
          tone={locked ? "success" : "warning"}
        />
      )}
      <Text
        numberOfLines={1}
        style={[styles.networkLabel, terminal && styles.networkLabelTerminal]}
      >
        {label}
      </Text>
    </PressHighlight>
  );
}

function useSelectedProjectName(agents: ReturnType<typeof useBoard>["agents"]): string | null {
  const pathname = usePathname();
  const params = useGlobalSearchParams<{ project?: string }>();
  return useMemo(() => {
    if (pathname === "/board") return typeof params.project === "string" ? params.project : null;
    const setupProject = projectNameFromSetupPath(pathname);
    if (setupProject) return setupProject;
    const job = parseJobRoute(pathname);
    if (!job) return null;
    const agent = agents.find(
      (entry) =>
        entry.serverId === job.serverId &&
        ("agentId" in job
          ? entry.id === job.agentId
          : entry.labels?.[JOB_LABELS.attemptGroup] === job.attemptGroup),
    );
    if (isChatAgent(agent?.labels)) return null;
    return agent?.projectPlacement?.projectName ?? null;
  }, [agents, params.project, pathname]);
}

/** A project both PCs have is one row, since the board shows the jobs of both under its name. */
function useRailProjects() {
  const { projects } = useProjects();
  const isShared = useSharing() !== null;
  return useMemo(() => {
    if (!isShared) return projects;
    return [...new Map(projects.map((project) => [project.projectName, project])).values()];
  }, [isShared, projects]);
}

function MainNav() {
  const terminal = useLook() === "terminal";
  const { t } = useTranslation();
  const pathname = usePathname();
  const params = useGlobalSearchParams<{ pc?: string }>();
  const board = useBoard();
  const projects = useRailProjects();
  const { loadState } = useSchedules();
  const templateCount = useTemplateCount();
  const openAddProjectFlow = useOpenAddProject();
  const openAddProject = useCallback(() => openAddProjectFlow(), [openAddProjectFlow]);
  const selectedProject = useSelectedProjectName(board.agents);
  const chatCount = board.agents.filter(
    (agent) => !agent.archivedAt && isChatAgent(agent.labels),
  ).length;
  const openTab = parseTabRoute(pathname);
  const openAgent = openTab
    ? board.agents.find((agent) => agent.serverId === openTab.serverId && agent.id === openTab.id)
    : undefined;
  const showsChat = openTab?.kind === "draft" || isChatAgent(openAgent?.labels);
  const showsJob = openAgent !== undefined && !showsChat;
  const scheduleCount = loadState.status === "loaded" ? loadState.data.length : null;

  return (
    <>
      <ShellNavRow
        icon="board"
        label={t("shell.rail.board")}
        href={buildBoardRoute()}
        count={board.jobCount}
        active={(pathname === "/board" && !selectedProject && !params.pc) || showsJob}
        testID="shell-nav-board"
      />
      <ShellNavRow
        icon="chats"
        label={t("shell.rail.chats")}
        href={CHATS_ROUTE}
        count={chatCount}
        active={pathname.startsWith("/chats") || showsChat}
        testID="shell-nav-chats"
      />
      <ShellNavRow
        icon="jobs"
        label={t("shell.rail.jobs")}
        href={JOBS_ROUTE}
        active={pathname.startsWith("/jobs")}
        testID="shell-nav-jobs"
      />
      <ShellNavRow
        icon="templates"
        label={t("shell.rail.templates")}
        href={TEMPLATES_ROUTE}
        count={templateCount}
        active={pathname.startsWith("/templates")}
        testID="shell-nav-templates"
      />
      <ShellNavRow
        icon="schedules"
        label={t("shell.rail.schedules")}
        href={buildSchedulesRoute()}
        count={scheduleCount}
        active={pathname.startsWith("/schedules")}
        testID="shell-nav-schedules"
      />
      <Text style={[styles.sectionLabel, terminal && styles.sectionLabelTerminal]}>
        {terminal ? `# ${t("shell.rail.projects")}` : t("shell.rail.projects")}
      </Text>
      {projects.map((project) => (
        <ShellNavRow
          key={project.viewKey}
          icon="folder"
          keepsCase
          label={project.projectCustomName || project.projectName}
          href={buildBoardRoute(project.projectName)}
          count={board.jobCountByProject.get(project.projectName) ?? null}
          active={selectedProject === project.projectName}
        />
      ))}
      <ShellNavRow
        icon="plus"
        label={t("shell.rail.addProject")}
        quiet
        onPress={openAddProject}
        testID="shell-add-project"
      />
      <PcRows workingByHost={board.workingByHost} />
    </>
  );
}

/** The PCs linked in Wild OS. Pressing one narrows the board to its jobs. */
function PcRows({ workingByHost }: { workingByHost: ReadonlyMap<string, number> }) {
  const terminal = useLook() === "terminal";
  const { t } = useTranslation();
  const pathname = usePathname();
  const params = useGlobalSearchParams<{ pc?: string }>();
  const sharing = useSharing();
  if (!sharing) return null;
  const describe = (pc: LinkedPc) => {
    if (!pc.online) return t("sharing.rail.off");
    const count = pc.serverId ? (workingByHost.get(pc.serverId) ?? 0) : 0;
    const work = count > 0 ? t("sharing.rail.working", { count }) : t("sharing.rail.nothing");
    return pc.here ? t("sharing.rail.here", { work }) : work;
  };
  return (
    <>
      <Text style={[styles.sectionLabel, terminal && styles.sectionLabelTerminal]}>
        {terminal ? `# ${t("sharing.yourPcs")}` : t("sharing.yourPcs")}
      </Text>
      {linkedPcs(sharing).map((pc) => (
        <ShellNavRow
          key={pc.serverId ?? pc.name}
          icon={pc.type === "laptop" ? "laptop" : "monitor"}
          keepsCase
          label={pc.name}
          detail={describe(pc)}
          online={pc.online}
          href={pc.serverId ? buildPcBoardRoute(pc.serverId) : undefined}
          active={pathname === "/board" && params.pc !== undefined && params.pc === pc.serverId}
          testID={`shell-pc-${pc.here ? "here" : pc.name}`}
        />
      ))}
    </>
  );
}

function SettingsBackRow() {
  const { t } = useTranslation();
  const returnHref = useSettingsReturnStore((state) => state.href);
  const beforeNavigate = useContext(BeforeNavigateContext);
  const [hovered, setHovered] = useState(false);
  const handleHoverIn = useCallback(() => setHovered(true), []);
  const handleHoverOut = useCallback(() => setHovered(false), []);
  const handlePress = useCallback(
    () => navigateFromSidebar(returnHref, beforeNavigate),
    [beforeNavigate, returnHref],
  );
  return (
    <PressHighlight
      accessibilityRole="link"
      accessibilityLabel={t("shell.settingsNav.back")}
      onPress={handlePress}
      onHoverIn={handleHoverIn}
      onHoverOut={handleHoverOut}
      style={[styles.backRow, hovered && styles.rowHovered]}
      testID="shell-settings-back"
    >
      <ToneIcon name="back" size={NAV_ICON_SIZE} tone="foreground" />
      <Text numberOfLines={1} style={styles.backLabel}>
        {t("shell.settingsNav.title")}
      </Text>
    </PressHighlight>
  );
}

function SettingsNav() {
  const { t } = useTranslation();
  const current = gangerSettingsSectionFromPath(usePathname());
  return (
    <>
      <SettingsBackRow />
      {GANGER_SETTINGS_SECTIONS.map((section) => (
        <ShellNavRow
          key={section}
          icon={GANGER_SETTINGS_ICONS[section]}
          label={t(GANGER_SETTINGS_LABEL_KEYS[section])}
          href={buildGangerSettingsRoute(section)}
          active={current === section}
          testID={`shell-settings-${section}`}
        />
      ))}
    </>
  );
}

function RailFooter() {
  const terminal = useLook() === "terminal";
  const { t } = useTranslation();
  const pathname = usePathname();
  return (
    <View style={styles.footer}>
      <NetworkStatusLine />
      {terminal ? null : <View style={styles.divider} />}
      <ShellNavRow
        icon="settings"
        label={t("shell.rail.settings")}
        href={buildGangerSettingsRoute("connections")}
        active={isSettingsPath(pathname)}
        testID="shell-nav-settings"
      />
      <View style={styles.footerEnd} />
    </View>
  );
}

function HostJobQueue({ serverId }: { serverId: string }) {
  useHostJobQueue(serverId);
  return null;
}

function RailContent() {
  const pathname = usePathname();
  const board = useBoard();
  // The rail stays mounted on every desktop screen, so planned jobs keep starting from here.
  useWaitingJobRunner(board.agents);
  const hosts = useHosts();
  useTrackSettingsReturn();
  const inSettings = isSettingsPath(pathname);
  return (
    <View style={styles.container}>
      {hosts.map((host) => (
        <HostJobQueue key={host.serverId} serverId={host.serverId} />
      ))}
      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
        {inSettings ? <SettingsNav /> : <MainNav />}
      </ScrollView>
      {inSettings ? null : <RailFooter />}
    </View>
  );
}

/** The Wild OS rail: navigation and projects, or the Settings sections while in Settings. */
export function ShellSidebar({ onBeforeNavigate }: { onBeforeNavigate?: () => void }) {
  return (
    <BeforeNavigateContext.Provider value={onBeforeNavigate}>
      <RailContent />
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
    paddingTop: 6,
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
  rowTerminal: {
    height: 26,
    marginHorizontal: 0,
    paddingHorizontal: 14,
    gap: 6,
  },
  rowTall: {
    height: 46,
  },
  rowLines: {
    flex: 1,
    minWidth: 0,
  },
  rowLabelAbove: {
    flex: 0,
  },
  rowDetail: {
    fontSize: 12 * theme.textScale,
    lineHeight: 17,
    fontWeight: theme.fontWeight.normal,
    color: theme.colors.foregroundMuted,
  },
  pcDot: {
    width: 8,
    height: 8,
    borderRadius: 2,
  },
  pcDotOn: {
    backgroundColor: theme.colors.statusDotSuccess,
  },
  pcDotOff: {
    borderWidth: 1.5,
    borderColor: theme.colors.foregroundMuted,
  },
  pointer: {
    width: 10,
    fontSize: 12 * theme.textScale,
    color: theme.colors.accent,
  },
  rowLabelTerminal: {
    fontSize: 12.5 * theme.textScale,
    fontWeight: theme.fontWeight.normal,
    color: theme.colors.foregroundSecondary,
    textTransform: "lowercase",
  },
  rowLabelTerminalActive: {
    color: theme.colors.foreground,
  },
  rowLabelKept: {
    textTransform: "none",
  },
  sectionLabelTerminal: {
    paddingHorizontal: 14,
    fontSize: 12.5 * theme.textScale,
    fontWeight: theme.fontWeight.normal,
    color: theme.colors.foregroundExtraMuted,
    textTransform: "lowercase",
  },
  networkLineTerminal: {
    marginHorizontal: 0,
    paddingVertical: 4,
    paddingHorizontal: 14,
    gap: 8,
  },
  networkSquare: {
    width: 8,
    height: 8,
    backgroundColor: theme.colors.statusDotSuccess,
  },
  networkSquareOpen: {
    backgroundColor: theme.colors.statusDotWarning,
  },
  networkLabelTerminal: {
    textTransform: "lowercase",
  },
  rowHovered: {
    backgroundColor: theme.colors.surfaceSidebarHover,
  },
  rowSelected: {
    backgroundColor: theme.colors.surfaceSidebarSelected,
  },
  rowLabel: {
    flex: 1,
    minWidth: 0,
    fontSize: 14 * theme.textScale,
    fontWeight: WEIGHT_REGULAR,
    color: theme.colors.foreground,
  },
  rowLabelActive: {
    fontWeight: WEIGHT_MEDIUM,
  },
  rowLabelQuiet: {
    fontSize: 13.5 * theme.textScale,
    fontWeight: theme.fontWeight.normal,
    color: theme.colors.foregroundSecondary,
  },
  rowCount: {
    fontSize: 12.5 * theme.textScale,
    color: theme.colors.foregroundMuted,
    fontVariant: ["tabular-nums"],
  },
  sectionLabel: {
    paddingTop: 16,
    paddingHorizontal: 20,
    paddingBottom: 6,
    fontSize: 11.5 * theme.textScale,
    fontWeight: WEIGHT_MEDIUM,
    color: theme.colors.foregroundMuted,
  },
  footer: {
    gap: 2,
  },
  networkLine: {
    marginHorizontal: 10,
    paddingVertical: 8,
    paddingHorizontal: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderRadius: theme.borderRadius.lg,
  },
  networkLabel: {
    flexShrink: 1,
    minWidth: 0,
    fontSize: 12.5 * theme.textScale,
    color: theme.colors.foregroundSecondary,
  },
  divider: {
    height: 1,
    marginVertical: 6,
    backgroundColor: theme.colors.border,
  },
  footerEnd: {
    height: 10,
  },
  backRow: {
    height: 40,
    marginHorizontal: 10,
    marginBottom: 6,
    paddingHorizontal: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderRadius: theme.borderRadius.lg,
  },
  backLabel: {
    fontSize: 15 * theme.textScale,
    fontWeight: WEIGHT_SEMIBOLD,
    color: theme.colors.foreground,
  },
}));
