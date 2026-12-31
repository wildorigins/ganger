import { useLocalSearchParams } from "expo-router";
import { Network } from "lucide-react-native";
import { useCallback, useMemo, useRef, useState } from "react";
import { TravellingCard, TravellingCards } from "@/motion/cards";
import { Roll } from "@/motion/roll";
import { ScrollView, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { Button } from "@/components/ui/button";
import { CompactHeader } from "@/components/headers/compact-header";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { useIsCompactFormFactor } from "@/constants/layout";
import { BoardCard, ToneDot } from "@/board/board-card";
import type { BoardColumnId, BoardTone } from "@ganger/protocol/board";
import { BOARD_COLUMNS, type BoardModel } from "@/board/board-model";
import { PlannerSheet } from "@/board/planner-sheet";
import { usePlannerShortcut } from "@/board/job-shortcuts";
import { ProjectSetupButton } from "@/project-setup/project-setup-button";
import { IssuesButton } from "@/issues/issues-button";
import { IssuesDialogHost } from "@/issues/start-from-issues-dialog";
import { linkedPcs } from "@/sharing/sharing-model";
import { useSharing } from "@/sharing/use-sharing";
import { VersionsBanner } from "@/sharing/versions";
import { useNewJobsPause } from "@/board/job-queue";
import { useBoard, useBoardClock } from "@/board/use-board";
import { useStartupHold } from "@/desktop/startup/startup-gate";
import { useFirstJobListPending } from "@/desktop/startup/use-first-job-list-pending";
import { useShellSearchStore } from "@/shell/app-top-bar";
import { ShellTextInput } from "@/shell/shell-text-input";
import type { EditingTextInputHandle } from "@/components/ui/text-input";
import type { Theme } from "@/styles/theme";

const COLUMN_TONE: Record<BoardColumnId, BoardTone> = {
  "up-next": "idle",
  working: "running",
  "needs-you": "danger",
  review: "warning",
};

const ThemedNetwork = withUnistyles(Network);
const secondaryIconMapping = (theme: Theme) => ({ color: theme.colors.foregroundSecondary });

function WideColumns({ board, now, scope }: { board: BoardModel; now: Date; scope: string }) {
  const { t } = useTranslation();
  const layout = BOARD_COLUMNS.map((column) =>
    board.columns[column.id].map((job) => job.key).join(),
  ).join("|");
  return (
    <TravellingCards scope={scope} layout={layout} style={styles.columns}>
      {BOARD_COLUMNS.map((column) => {
        const jobs = board.columns[column.id];
        return (
          <View key={column.id} style={styles.column} testID={`board-column-${column.id}`}>
            <View style={styles.columnHeader}>
              <ToneDot tone={COLUMN_TONE[column.id]} />
              <Text style={styles.columnTitle}>{t(column.titleKey)}</Text>
              <Text style={styles.columnCount}>
                <Roll text={String(jobs.length)} />
              </Text>
            </View>
            <ScrollView style={styles.columnScroll} contentContainerStyle={styles.columnBody}>
              {jobs.map((job) => (
                <TravellingCard key={job.key} id={job.key}>
                  <BoardCard job={job} now={now} />
                </TravellingCard>
              ))}
            </ScrollView>
          </View>
        );
      })}
    </TravellingCards>
  );
}

/** Four columns do not fit a phone, so it shows one at a time, picked above the cards. */
function CompactColumns({ board, now }: { board: BoardModel; now: Date }) {
  const { t } = useTranslation();
  const [picked, setPicked] = useState<BoardColumnId | null>(null);
  const fallback: BoardColumnId = board.columns["needs-you"].length > 0 ? "needs-you" : "working";
  const column = picked ?? fallback;
  const options = useMemo(
    () =>
      BOARD_COLUMNS.map((entry) => ({
        value: entry.id,
        label: `${t(entry.titleKey)} ${board.columns[entry.id].length}`,
        testID: `board-column-${entry.id}`,
      })),
    [board.columns, t],
  );
  return (
    <View style={styles.compactColumns}>
      <SegmentedControl size="sm" options={options} value={column} onValueChange={setPicked} />
      <ScrollView style={styles.columnScroll} contentContainerStyle={styles.columnBody}>
        {board.columns[column].map((job) => (
          <BoardCard key={job.key} job={job} now={now} />
        ))}
      </ScrollView>
    </View>
  );
}

/** With another PC linked, the board says whose jobs it shows. */
function useBoardPcs(pcId: string | null): { name: string | null; summary: string } | null {
  const { t } = useTranslation();
  const sharing = useSharing();
  if (!sharing) return null;
  const pcs = linkedPcs(sharing);
  const only = pcId ? pcs.find((pc) => pc.serverId === pcId) : undefined;
  if (only) return { name: only.name, summary: t("sharing.board.onlyThisPc") };
  const off = pcs.find((pc) => !pc.online);
  if (off) return { name: null, summary: t("sharing.board.isOff", { name: off.name }) };
  return { name: null, summary: t(pcs.length === 2 ? "sharing.board.both" : "sharing.board.all") };
}

/** New jobs can be paused from a phone, so the board says so and can undo it. */
function PausedNotice() {
  const { t } = useTranslation();
  const { paused, resume } = useNewJobsPause();
  if (!paused) return null;
  return (
    <View style={styles.paused} testID="board-new-jobs-paused">
      <Text style={styles.pausedText}>{t("board.pause.notice")}</Text>
      <Button variant="outline" size="sm" onPress={resume} testID="board-resume-new-jobs">
        {t("board.pause.resume")}
      </Button>
    </View>
  );
}

export function BoardScreen() {
  const isCompact = useIsCompactFormFactor();
  const params = useLocalSearchParams<{ project?: string; pc?: string }>();
  const projectName = typeof params.project === "string" ? params.project : null;
  const query = useShellSearchStore((state) => state.query);
  const pcId = typeof params.pc === "string" ? params.pc : null;
  const board = useBoard({ projectName, query, pcId });
  const pcs = useBoardPcs(pcId);
  const now = useBoardClock();
  // At start-up the window opens on a board with its jobs, not on empty columns.
  useStartupHold(useFirstJobListPending());

  const goalInput = useRef<EditingTextInputHandle>(null);
  const [goal, setGoal] = useState("");
  const [plannerGoal, setPlannerGoal] = useState<string | null>(null);
  const openPlanner = useCallback(() => setPlannerGoal(goal.trim()), [goal]);
  usePlannerShortcut(openPlanner);
  const closePlanner = useCallback((started: boolean) => {
    setPlannerGoal(null);
    if (started) {
      setGoal("");
      goalInput.current?.reset();
    }
  }, []);

  const { t } = useTranslation();
  const title = projectName ?? pcs?.name ?? t("board.title");
  const counts = t("board.summary", {
    projects: t(board.projectCount === 1 ? "board.projectsOne" : "board.projectsMany", {
      count: board.projectCount,
    }),
    agents: t(board.runningCount === 1 ? "board.agentsRunningOne" : "board.agentsRunningMany", {
      count: board.runningCount,
    }),
  });
  const summary = pcs?.summary ?? counts;
  return (
    <View style={styles.root}>
      {isCompact ? <CompactHeader navigation="menu" title={title} /> : null}
      <View style={[styles.screen, isCompact && styles.screenCompact]} testID="board-screen">
        {isCompact ? null : (
          <View style={styles.header}>
            <View style={styles.headerTitle}>
              <Text style={styles.title}>{title}</Text>
              {projectName ? <ProjectSetupButton projectName={projectName} /> : null}
              <Text style={styles.summary}>{summary}</Text>
            </View>
            {board.finishedTodayCount > 0 ? (
              <Text style={styles.finished}>
                {t("board.finishedToday", { count: board.finishedTodayCount })}
              </Text>
            ) : null}
          </View>
        )}
        <VersionsBanner />
        <View style={styles.goal}>
          <ThemedNetwork size={19} strokeWidth={1.8} uniProps={secondaryIconMapping} />
          <ShellTextInput
            ref={goalInput}
            initialValue=""
            onChangeText={setGoal}
            onSubmitEditing={openPlanner}
            placeholder={isCompact ? t("board.goalPlaceholderShort") : t("board.goalPlaceholder")}
            accessibilityLabel={t("board.goalLabel")}
            style={styles.goalInput}
            testID="board-goal-input"
          />
          <IssuesButton projectName={projectName} />
          <Button
            variant="default"
            onPress={openPlanner}
            style={styles.planIt}
            textStyle={styles.planItText}
            testID="board-plan-it"
          >
            {t("board.planIt")}
          </Button>
        </View>
        <PausedNotice />
        {isCompact ? (
          <CompactColumns board={board} now={now} />
        ) : (
          <WideColumns
            board={board}
            now={now}
            scope={`${projectName ?? ""}/${pcId ?? ""}/${query}`}
          />
        )}
        {plannerGoal !== null ? (
          <PlannerSheet
            initialGoal={plannerGoal}
            projectName={projectName}
            onClose={closePlanner}
          />
        ) : null}
        <IssuesDialogHost />
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  root: {
    flex: 1,
    minWidth: 0,
    backgroundColor: theme.colors.surface0,
  },
  screenCompact: {
    paddingTop: theme.spacing[3],
    paddingHorizontal: theme.spacing[4],
    paddingBottom: theme.spacing[4],
    gap: theme.spacing[3],
  },
  compactColumns: {
    flex: 1,
    minHeight: 0,
    gap: theme.spacing[3],
  },
  screen: {
    flex: 1,
    minWidth: 0,
    paddingTop: theme.spacing[6],
    paddingHorizontal: theme.spacing[7],
    paddingBottom: theme.spacing[6],
    gap: 18,
    backgroundColor: theme.colors.surface0,
  },
  header: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: theme.spacing[4],
  },
  headerTitle: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: theme.spacing[3],
    minWidth: 0,
  },
  title: {
    fontSize: theme.fontSize["4xl"],
    fontWeight: theme.fontWeight.semibold,
    letterSpacing: -0.4,
    color: theme.colors.foreground,
  },
  summary: {
    fontSize: 13 * theme.textScale,
    color: theme.colors.foregroundMuted,
  },
  finished: {
    fontSize: 13 * theme.textScale,
    color: theme.colors.accent,
  },
  goal: {
    height: 52,
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
    paddingLeft: theme.spacing[4],
    paddingRight: 10,
    borderRadius: theme.borderRadius.xl,
    backgroundColor: theme.colors.surfaceCard,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  paused: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: theme.spacing[3],
    paddingHorizontal: 2,
  },
  pausedText: {
    flexShrink: 1,
    fontSize: 13 * theme.textScale,
    color: theme.colors.foregroundMuted,
  },
  planIt: {
    paddingHorizontal: 18,
  },
  planItText: {
    fontSize: 13 * theme.textScale,
    fontWeight: theme.fontWeight.semibold,
  },
  goalInput: {
    flex: 1,
    minWidth: 0,
    height: 50,
    fontSize: theme.fontSize.base,
    color: theme.colors.foreground,
    fontFamily: theme.fontFamily.ui,
  },
  columns: {
    flex: 1,
    minHeight: 0,
    flexDirection: "row",
    gap: theme.spacing[3],
  },
  column: {
    flex: 1,
    minWidth: 0,
    gap: 10,
  },
  columnHeader: {
    height: 35,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingHorizontal: 2,
    paddingBottom: 6,
    marginBottom: 2,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  columnTitle: {
    fontSize: 13.5 * theme.textScale,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
  },
  columnCount: {
    fontSize: 12.5 * theme.textScale,
    color: theme.colors.foregroundMuted,
  },
  columnScroll: {
    flex: 1,
  },
  columnBody: {
    gap: 10,
  },
}));
