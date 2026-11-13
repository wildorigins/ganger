import { useLocalSearchParams } from "expo-router";
import { Network } from "lucide-react-native";
import { useCallback, useRef, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { Button } from "@/components/ui/button";
import { BoardCard, ToneDot } from "@/board/board-card";
import {
  BOARD_COLUMNS,
  describeBoardSummary,
  type BoardColumnId,
  type BoardTone,
} from "@/board/board-model";
import { PlannerSheet } from "@/board/planner-sheet";
import { useBoard, useBoardClock } from "@/board/use-board";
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

export function BoardScreen() {
  const params = useLocalSearchParams<{ project?: string }>();
  const projectName = typeof params.project === "string" ? params.project : null;
  const query = useShellSearchStore((state) => state.query);
  const board = useBoard({ projectName, query });
  const now = useBoardClock();

  const goalInput = useRef<EditingTextInputHandle>(null);
  const [goal, setGoal] = useState("");
  const [plannerGoal, setPlannerGoal] = useState<string | null>(null);
  const openPlanner = useCallback(() => setPlannerGoal(goal.trim()), [goal]);
  const closePlanner = useCallback((started: boolean) => {
    setPlannerGoal(null);
    if (started) {
      setGoal("");
      goalInput.current?.reset();
    }
  }, []);

  return (
    <View style={styles.screen} testID="board-screen">
      <View style={styles.header}>
        <View style={styles.headerTitle}>
          <Text style={styles.title}>{projectName ?? "Board"}</Text>
          <Text style={styles.summary}>{describeBoardSummary(board)}</Text>
        </View>
        {board.finishedTodayCount > 0 ? (
          <Text style={styles.finished}>{board.finishedTodayCount} finished today</Text>
        ) : null}
      </View>
      <View style={styles.goal}>
        <ThemedNetwork size={19} strokeWidth={1.8} uniProps={secondaryIconMapping} />
        <ShellTextInput
          ref={goalInput}
          initialValue=""
          onChangeText={setGoal}
          onSubmitEditing={openPlanner}
          placeholder="Describe a goal. The planner splits it into jobs."
          accessibilityLabel="Goal for the planner"
          style={styles.goalInput}
          testID="board-goal-input"
        />
        <Button variant="default" onPress={openPlanner} testID="board-plan-it">
          Plan it
        </Button>
      </View>
      <View style={styles.columns}>
        {BOARD_COLUMNS.map((column) => {
          const jobs = board.columns[column.id];
          return (
            <View key={column.id} style={styles.column} testID={`board-column-${column.id}`}>
              <View style={styles.columnHeader}>
                <ToneDot tone={COLUMN_TONE[column.id]} />
                <Text style={styles.columnTitle}>{column.title}</Text>
                <Text style={styles.columnCount}>{jobs.length}</Text>
              </View>
              <ScrollView style={styles.columnScroll} contentContainerStyle={styles.columnBody}>
                {jobs.map((job) => (
                  <BoardCard key={job.key} job={job} now={now} />
                ))}
              </ScrollView>
            </View>
          );
        })}
      </View>
      {plannerGoal !== null ? (
        <PlannerSheet initialGoal={plannerGoal} projectName={projectName} onClose={closePlanner} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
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
    fontSize: 13,
    color: theme.colors.foregroundMuted,
  },
  finished: {
    fontSize: 13,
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
    backgroundColor: theme.colors.surface1,
    borderWidth: 1,
    borderColor: theme.colors.border,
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
    padding: 10,
    gap: 10,
    borderRadius: theme.borderRadius.xl,
    backgroundColor: theme.colors.surface1,
  },
  columnHeader: {
    height: 28,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingHorizontal: theme.spacing[1.5],
  },
  columnTitle: {
    fontSize: 13.5,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
  },
  columnCount: {
    fontSize: 12.5,
    color: theme.colors.foregroundMuted,
  },
  columnScroll: {
    flex: 1,
  },
  columnBody: {
    gap: 10,
  },
}));
