import { router, useGlobalSearchParams, usePathname, type Href } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Modal, ScrollView, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { MotionView } from "@/components/ui/motion-view";
import { StyleSheet } from "react-native-unistyles";
import { useOverlayRegistration, type KeyboardInputEvent } from "@/keyboard";
import { useGlobalOverlayLayer } from "@/lib/overlay-root";
import { BOARD_COLUMNS, type BoardJob } from "@/board/board-model";
import { PlannerSheet } from "@/board/planner-sheet";
import { useBoard } from "@/board/use-board";
import { useCommandCenterContributions } from "@/command-center/provider";
import type { CommandCenterContribution } from "@/command-center/contributions";
import { PressHighlight } from "@/components/ui/press-highlight";
import type { EditingTextInputHandle } from "@/components/ui/text-input";
import { useColorScheme } from "@/hooks/use-color-scheme";
import { useAppSettings } from "@/hooks/use-settings";
import { useOpenAddProject } from "@/hooks/use-open-add-project";
import { useProjects } from "@/hooks/use-projects";
import { useKeyboardShortcutsStore } from "@/stores/keyboard-shortcuts-store";
import { THEME_OPTIONS } from "@/styles/theme";
import { buildBoardRoute, buildSchedulesRoute } from "@/utils/host-routes";
import { WEIGHT_SEMIBOLD } from "@/shell/frame-type";
import { KeyHint } from "@/shell/key-hint";
import {
  buildPaletteSections,
  movePaletteSelection,
  quoteGoal,
  type PaletteChord,
  type PaletteItem,
  type PaletteSectionId,
} from "@/shell/command-palette-model";
import {
  buildGangerSettingsRoute,
  GANGER_SETTINGS_ICONS,
  GANGER_SETTINGS_LABEL_KEYS,
  GANGER_SETTINGS_SECTIONS,
} from "@/shell/settings-sections";
import { chatsFrom } from "@/screens/chats-screen";
import { agentTab } from "@/shell/tabs/model";
import { openShellTab } from "@/shell/tabs/routes";
import { useNewChat } from "@/shell/tabs/use-tab-actions";
import { CHATS_ROUTE, JOBS_ROUTE, TEMPLATES_ROUTE } from "@/shell/shell-sidebar";
import { buildProjectSetupRoute } from "@/project-setup/routes";
import { useIssuesDialogStore } from "@/issues/issues-dialog-store";
import { ShellTextInput } from "@/shell/shell-text-input";
import { ToneIcon } from "@/shell/shell-icons";
import { openBoardJob } from "@/board/board-card";

const SELECTED = { selected: true } as const;

const PALETTE_KEYS = ["Escape", "Enter", "ArrowUp", "ArrowDown", "Tab", "p", "n", "j"] as const;
const CHORD_LABEL_KEYS: Record<PaletteChord, string> = {
  p: "shell.keys.ctrlP",
  n: "shell.keys.ctrlN",
  j: "shell.keys.ctrlJ",
};
const SECTION_TITLE_KEYS: Record<PaletteSectionId, string> = {
  jobs: "shell.palette.jobs",
  chats: "shell.rail.chats",
  projects: "shell.palette.projects",
  actions: "shell.palette.actions",
};

function go(href: Href) {
  router.navigate(href);
}

function columnTitleKey(job: BoardJob): string {
  return BOARD_COLUMNS.find((column) => column.id === job.column)?.titleKey ?? "board.title";
}

/** Rows other parts of the app register, such as a job's model and mode switches. */
function contributionItem(contribution: CommandCenterContribution): PaletteItem {
  const presentation = contribution.presentation;
  const title = presentation.kind === "action" ? presentation.title : presentation.path.join(" › ");
  return {
    id: `contribution:${contribution.id}`,
    section: "actions",
    icon: "settings",
    title,
    detail: presentation.kind === "action" ? (presentation.sectionTitle ?? null) : null,
    keywords: contribution.keywords,
    always: false,
    run: () => void contribution.run(),
  };
}

function usePaletteItems(query: string, onPlan: (goal: string) => void): PaletteItem[] {
  const { t } = useTranslation();
  const board = useBoard();
  const { projects } = useProjects();
  const openAddProject = useOpenAddProject();
  const newChat = useNewChat();
  const contributions = useCommandCenterContributions();
  const { settings, updateSettings } = useAppSettings();
  const systemScheme = useColorScheme();
  const chosen = THEME_OPTIONS.find((option) => option.name === settings.theme);
  // "auto" and plugin themes follow the system, so the system decides which way to switch.
  const isDark =
    chosen && "theme" in chosen ? chosen.theme.colorScheme === "dark" : systemScheme === "dark";

  return useMemo(() => {
    const items: PaletteItem[] = [];
    const jobs = [
      ...board.columns["needs-you"],
      ...board.columns.working,
      ...board.columns.review,
      ...board.columns["up-next"],
    ];
    for (const job of jobs) {
      const status = t(columnTitleKey(job));
      const showProject = () => go(buildBoardRoute(job.projectName));
      items.push({
        id: `job:${job.key}`,
        section: "jobs",
        icon: "job",
        title: job.title,
        detail: job.projectName ? `${status} · ${job.projectName}` : status,
        keywords: [job.projectName ?? "", job.planTitle ?? ""],
        always: true,
        run: () => openBoardJob(job),
        more: [
          {
            id: `job-open:${job.key}`,
            section: "actions",
            icon: "job",
            title: t("shell.palette.openJob"),
            detail: null,
            keywords: [],
            always: true,
            run: () => openBoardJob(job),
          },
          ...(job.projectName
            ? [
                {
                  id: `job-project:${job.key}`,
                  section: "actions" as const,
                  icon: "folder" as const,
                  title: t("shell.palette.showProject", { project: job.projectName }),
                  detail: null,
                  keywords: [],
                  always: true,
                  run: showProject,
                },
              ]
            : []),
        ],
      });
    }

    for (const chat of chatsFrom(board.agents, "")) {
      const project = chat.projectPlacement?.projectName ?? null;
      items.push({
        id: `chat:${chat.serverId}:${chat.id}`,
        section: "chats",
        icon: "chats",
        title: chat.title?.trim() || t("tabs.untitled"),
        detail: project,
        keywords: [project ?? ""],
        always: false,
        run: () => openShellTab(agentTab(chat.serverId, chat.id)),
      });
    }

    for (const project of projects) {
      const name = project.projectCustomName || project.projectName;
      items.push({
        id: `project:${project.viewKey}`,
        section: "projects",
        icon: "folder",
        title: name,
        detail: t("shell.palette.project"),
        keywords: [project.projectName],
        always: false,
        run: () => go(buildBoardRoute(project.projectName)),
        more: [
          {
            id: `project-setup:${project.viewKey}`,
            section: "projects",
            icon: "settings",
            title: t("project.setupFor", { project: name }),
            detail: t("shell.palette.project"),
            keywords: ["setup", "checks", "agents.md", project.projectName],
            always: false,
            run: () => go(buildProjectSetupRoute(project.projectName)),
          },
        ],
      });
    }

    const goal = quoteGoal(query);
    items.push({
      id: "plan",
      section: "actions",
      icon: "templates",
      title: goal ? t("shell.palette.planGoal", { goal }) : t("shell.palette.planAGoal"),
      detail: t("shell.palette.planner"),
      chord: "p",
      keywords: ["plan", "goal", "new", "job", "planner"],
      always: true,
      pinned: true,
      run: () => onPlan(query.trim()),
    });
    items.push({
      id: "template",
      section: "actions",
      icon: "plus",
      title: t("shell.palette.newFromTemplate"),
      detail: t("shell.rail.templates"),
      chord: "n",
      keywords: ["new", "job", "template"],
      always: true,
      pinned: true,
      run: () => go(TEMPLATES_ROUTE),
    });
    items.push({
      id: "new-chat",
      section: "actions",
      icon: "chats",
      title: t("tabs.newChat"),
      detail: t("shell.rail.chats"),
      keywords: ["chat", "new", "tab"],
      always: false,
      run: newChat,
    });
    board.columns["needs-you"].forEach((job, index) => {
      items.push({
        id: `answer:${job.key}`,
        section: "actions",
        icon: "answer",
        title: t("shell.palette.answer", { title: job.title }),
        detail: t("board.columns.needsYou"),
        chord: index === 0 ? "j" : undefined,
        keywords: ["answer", "reply", "question", job.projectName ?? ""],
        always: true,
        pinned: true,
        run: () => openBoardJob(job),
      });
    });

    const screens: { id: string; icon: PaletteItem["icon"]; label: string; href: Href }[] = [
      { id: "board", icon: "board", label: t("shell.rail.board"), href: buildBoardRoute() },
      { id: "chats", icon: "chats", label: t("shell.rail.chats"), href: CHATS_ROUTE },
      { id: "jobs", icon: "jobs", label: t("shell.rail.jobs"), href: JOBS_ROUTE },
      {
        id: "templates",
        icon: "templates",
        label: t("shell.rail.templates"),
        href: TEMPLATES_ROUTE,
      },
      {
        id: "schedules",
        icon: "schedules",
        label: t("shell.rail.schedules"),
        href: buildSchedulesRoute(),
      },
    ];
    for (const screen of screens) {
      items.push({
        id: `go:${screen.id}`,
        section: "actions",
        icon: screen.icon,
        title: t("shell.palette.goTo", { screen: screen.label }),
        detail: null,
        keywords: [screen.label, "open", "show"],
        always: false,
        run: () => go(screen.href),
      });
    }
    for (const section of GANGER_SETTINGS_SECTIONS) {
      items.push({
        id: `settings:${section}`,
        section: "actions",
        icon: GANGER_SETTINGS_ICONS[section],
        title: t("shell.palette.settingsPage", { page: t(GANGER_SETTINGS_LABEL_KEYS[section]) }),
        detail: t("shell.rail.settings"),
        keywords: ["settings", "preferences"],
        always: false,
        run: () => go(buildGangerSettingsRoute(section)),
      });
    }
    items.push({
      id: "theme",
      section: "actions",
      icon: "theme",
      title: isDark ? t("shell.palette.lightMode") : t("shell.palette.darkMode"),
      detail: t("shell.settingsNav.appearance"),
      keywords: ["theme", "light", "dark", "mode", "appearance"],
      always: false,
      run: () => void updateSettings({ theme: isDark ? "light" : "dark" }),
    });
    items.push({
      id: "github-issues",
      section: "actions",
      icon: "templates",
      title: t("issues.title"),
      detail: t("shell.rail.board"),
      keywords: ["github", "issues", "issue", "start"],
      always: false,
      run: () => {
        go(buildBoardRoute());
        useIssuesDialogStore.getState().open(null);
      },
    });
    items.push({
      id: "add-project",
      section: "actions",
      icon: "plus",
      title: t("shell.rail.addProject"),
      detail: t("shell.palette.projects"),
      keywords: ["project", "folder", "repo", "open"],
      always: false,
      run: () => openAddProject(),
    });
    // The root actions are Paseo's own navigation, which the rows above replace.
    for (const contribution of contributions.contributions) {
      if (contribution.id.startsWith("root:")) continue;
      items.push(contributionItem(contribution));
    }
    return items;
  }, [
    board.agents,
    board.columns,
    newChat,
    contributions.contributions,
    isDark,
    onPlan,
    openAddProject,
    projects,
    query,
    t,
    updateSettings,
  ]);
}

function PaletteRow({
  item,
  active,
  onHover,
  onPress,
}: {
  item: PaletteItem;
  active: boolean;
  onHover: (id: string) => void;
  onPress: (item: PaletteItem) => void;
}) {
  const { t } = useTranslation();
  const handleHover = useCallback(() => onHover(item.id), [item.id, onHover]);
  const handlePress = useCallback(() => onPress(item), [item, onPress]);
  let hint: string | null = null;
  if (active) hint = t("shell.keys.enter");
  else if (item.chord) hint = t(CHORD_LABEL_KEYS[item.chord]);
  return (
    <PressHighlight
      accessibilityRole="button"
      accessibilityState={active ? SELECTED : undefined}
      onHoverIn={handleHover}
      onPress={handlePress}
      style={[styles.row, active && styles.rowActive]}
      testID="palette-row"
    >
      <ToneIcon name={item.icon} size={16} />
      <Text numberOfLines={1} style={styles.rowTitle}>
        {item.title}
      </Text>
      {item.detail ? (
        <Text numberOfLines={1} style={styles.rowDetail}>
          {item.detail}
        </Text>
      ) : null}
      {hint ? <KeyHint label={hint} /> : null}
    </PressHighlight>
  );
}

function PaletteFooter() {
  const { t } = useTranslation();
  return (
    <View style={styles.footer}>
      <View style={styles.footerHint}>
        <KeyHint label={t("shell.keys.up")} />
        <KeyHint label={t("shell.keys.down")} />
        <Text style={styles.footerText}>{t("shell.palette.move")}</Text>
      </View>
      <View style={styles.footerHint}>
        <KeyHint label={t("shell.keys.enter")} />
        <Text style={styles.footerText}>{t("shell.palette.open")}</Text>
      </View>
      <View style={styles.footerHint}>
        <KeyHint label={t("shell.keys.tab")} />
        <Text style={styles.footerText}>{t("shell.palette.moreActions")}</Text>
      </View>
    </View>
  );
}

function CommandPalette({ onPlan }: { onPlan: (goal: string) => void }) {
  const { t } = useTranslation();
  const setOpen = useKeyboardShortcutsStore((state) => state.setCommandCenterOpen);
  const layer = useGlobalOverlayLayer("modal", true);
  const inputRef = useRef<EditingTextInputHandle>(null);
  const [query, setQuery] = useState("");
  const [moreOf, setMoreOf] = useState<PaletteItem | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const items = usePaletteItems(query, onPlan);

  const sections = useMemo(() => {
    if (moreOf) return [{ id: "actions" as const, items: [...(moreOf.more ?? [])] }];
    return buildPaletteSections(items, query);
  }, [items, moreOf, query]);
  const rows = useMemo(() => sections.flatMap((section) => section.items), [sections]);
  const activeRow = rows.find((row) => row.id === activeId) ?? rows[0] ?? null;

  const close = useCallback(() => setOpen(false), [setOpen]);
  const run = useCallback(
    (item: PaletteItem) => {
      setOpen(false);
      item.run();
    },
    [setOpen],
  );
  // A new query or list starts from its first row again.
  const changeQuery = useCallback((text: string) => {
    setMoreOf(null);
    setActiveId(null);
    setQuery(text);
  }, []);
  const showMore = useCallback((item: PaletteItem | null) => {
    setMoreOf(item);
    setActiveId(null);
  }, []);

  const handleKeyDown = useCallback(
    (event: KeyboardInputEvent): boolean => {
      if (event.ctrlKey && !event.altKey && !event.metaKey) {
        const chord = event.key.toLowerCase() as PaletteChord;
        const target =
          rows.find((row) => row.chord === chord) ?? items.find((i) => i.chord === chord);
        if (!target) return false;
        event.preventDefault();
        run(target);
        return true;
      }
      switch (event.key) {
        case "Escape":
          event.preventDefault();
          if (moreOf) showMore(null);
          else close();
          return true;
        case "Enter":
          if (!activeRow) return false;
          event.preventDefault();
          run(activeRow);
          return true;
        case "ArrowDown":
        case "ArrowUp":
          event.preventDefault();
          setActiveId(
            movePaletteSelection(rows, activeRow?.id ?? null, event.key === "ArrowDown" ? 1 : -1),
          );
          return true;
        case "Tab":
          event.preventDefault();
          if (moreOf) showMore(null);
          else if (activeRow?.more?.length) showMore(activeRow);
          return true;
        default:
          return false;
      }
    },
    [activeRow, close, items, moreOf, rows, run, showMore],
  );
  const setScope = useOverlayRegistration({
    keys: PALETTE_KEYS,
    active: true,
    layer,
    manageFocus: false,
    onKeyDown: handleKeyDown,
  });

  useEffect(() => {
    const timer = setTimeout(() => inputRef.current?.focus(), 0);
    return () => clearTimeout(timer);
  }, []);

  return (
    <Modal visible transparent animationType="none" onRequestClose={close}>
      <View style={styles.overlay}>
        <PressHighlight
          accessibilityLabel={t("shell.palette.close")}
          style={styles.backdrop}
          onPress={close}
        />
        <MotionView motion="dialog" ref={setScope} style={styles.panel} testID="command-palette">
          <View style={styles.searchRow}>
            <ToneIcon name="search" size={18} />
            <ShellTextInput
              ref={inputRef}
              initialValue=""
              onChangeText={changeQuery}
              placeholder={t("shell.header.search")}
              accessibilityLabel={t("shell.header.search")}
              autoCapitalize="none"
              autoCorrect={false}
              style={styles.input}
              testID="command-palette-input"
            />
            <KeyHint label={t("shell.keys.esc")} />
          </View>
          <ScrollView style={styles.results} keyboardShouldPersistTaps="always">
            {moreOf ? <Text style={styles.sectionTitle}>{moreOf.title}</Text> : null}
            {sections.map((section) => (
              <View key={section.id}>
                {moreOf ? null : (
                  <Text style={styles.sectionTitle}>{t(SECTION_TITLE_KEYS[section.id])}</Text>
                )}
                {section.items.map((item) => (
                  <PaletteRow
                    key={item.id}
                    item={item}
                    active={item.id === activeRow?.id}
                    onHover={setActiveId}
                    onPress={run}
                  />
                ))}
              </View>
            ))}
            {rows.length === 0 ? (
              <Text style={styles.empty}>{t("shell.palette.noMatches")}</Text>
            ) : null}
          </ScrollView>
          <PaletteFooter />
        </MotionView>
      </View>
    </Modal>
  );
}

/**
 * The command palette (board 19.8) on Ctrl K and the title bar's search box. Planning a goal from
 * it opens the planner here, over whatever screen the user is on.
 */
export function ShellCommandPalette() {
  const open = useKeyboardShortcutsStore((state) => state.commandCenterOpen);
  const pathname = usePathname();
  const params = useGlobalSearchParams<{ project?: string }>();
  const [plannerGoal, setPlannerGoal] = useState<string | null>(null);
  const projectName =
    pathname === "/board" && typeof params.project === "string" ? params.project : null;
  const closePlanner = useCallback(() => setPlannerGoal(null), []);
  return (
    <>
      {open ? <CommandPalette onPlan={setPlannerGoal} /> : null}
      {plannerGoal !== null ? (
        <PlannerSheet initialGoal={plannerGoal} projectName={projectName} onClose={closePlanner} />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create((theme) => ({
  overlay: {
    flex: 1,
    alignItems: "center",
    paddingTop: 88,
  },
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: "rgba(0, 0, 0, 0.5)" },
  panel: {
    width: 640,
    maxWidth: "92%",
    maxHeight: "80%",
    borderRadius: 14,
    overflow: "hidden",
    backgroundColor: theme.colors.surfaceDialog,
    borderWidth: 1,
    borderColor: theme.colors.borderDialog,
    boxShadow: "0 30px 80px rgba(0,0,0,0.5)",
  },
  searchRow: {
    height: 56,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 20,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  input: {
    flex: 1,
    minWidth: 0,
    height: 54,
    fontSize: 16 * theme.textScale,
    color: theme.colors.foreground,
    fontFamily: theme.fontFamily.ui,
    outlineWidth: 0,
  },
  results: {
    flexGrow: 0,
  },
  sectionTitle: {
    paddingTop: 10,
    paddingHorizontal: 20,
    paddingBottom: 4,
    fontSize: 11.5 * theme.textScale,
    fontWeight: WEIGHT_SEMIBOLD,
    color: theme.colors.foregroundMuted,
  },
  row: {
    height: 40,
    marginHorizontal: 8,
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderRadius: theme.borderRadius.lg,
  },
  rowActive: {
    backgroundColor: theme.colors.surfaceSidebarSelected,
  },
  rowTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: 13.5 * theme.textScale,
    color: theme.colors.foreground,
  },
  rowDetail: {
    flexShrink: 0,
    maxWidth: "45%",
    fontSize: 12 * theme.textScale,
    color: theme.colors.foregroundMuted,
  },
  empty: {
    paddingVertical: 16,
    paddingHorizontal: 20,
    fontSize: 13.5 * theme.textScale,
    color: theme.colors.foregroundMuted,
  },
  footer: {
    height: 40,
    marginTop: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
    paddingHorizontal: 20,
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
  },
  footerHint: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  footerText: {
    fontSize: 12 * theme.textScale,
    color: theme.colors.foregroundMuted,
  },
}));
