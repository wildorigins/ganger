import { router } from "expo-router";
import { useCallback } from "react";
import { create } from "zustand";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import { CompactHeader } from "@/components/headers/compact-header";
import { PressHighlight } from "@/components/ui/press-highlight";
import { useHostRuntimeClient, useHostRuntimeIsConnected } from "@/runtime/host-runtime";
import { useSessionStore, type Agent } from "@/stores/session-store";
import { CODE_SURFACE_DATASET } from "@/styles/code-surface";
import {
  buildBoardRoute,
  buildHostCompareRoute,
  buildHostJobRoute,
  buildHostReviewRoute,
} from "@/utils/host-routes";
import { readAttempt } from "@/board/compare-model";
import { ToneMark } from "@/board/board-card";
import {
  boardColumnForAgent,
  formatElapsed,
  jobsBeingReviewed,
  PLAN_LABELS,
  readPart,
} from "@/board/board-model";
import { JobIcon } from "@/board/job-icons";
import { PillButton } from "@/board/pill-button";
import { useBoardClock } from "@/board/use-board";

export type JobView = "work" | "details";

const SELECTED = { selected: true } as const;
const UNSELECTED = { selected: false } as const;

// The board's Answer button sits inside the card, whose own press opens the job too, so the view
// it asks for is kept here rather than in the address.
export const useRequestedJobView = create<{
  views: Record<string, JobView>;
  clear: (agentId: string) => void;
}>()((set) => ({
  views: {},
  clear: (agentId) =>
    set((state) => {
      const { [agentId]: _cleared, ...views } = state.views;
      return { views };
    }),
}));

export function openJobDetails(serverId: string, agentId: string): void {
  useRequestedJobView.setState((state) => ({ views: { ...state.views, [agentId]: "details" } }));
  router.navigate(buildHostJobRoute(serverId, agentId));
}

export function useJobStatus(agent: Agent) {
  const now = useBoardClock();
  const { t } = useTranslation();
  const reviewing = useSessionStore((store) => {
    const agents = store.sessions[agent.serverId]?.agents;
    return agents ? jobsBeingReviewed(agents.values()).has(agent.id) : false;
  });
  const column = boardColumnForAgent({
    ...agent,
    pendingPermissionCount: agent.pendingPermissions.length,
    serverLabel: "",
  });
  // The board keeps a job whose reviewer is at work in Working, and so does its own header.
  const state =
    reviewing && column.column === "review"
      ? {
          ...column,
          column: "working" as const,
          status: { key: "board.status.reviewing" },
          tone: "running" as const,
        }
      : column;
  const connected = useHostRuntimeIsConnected(agent.serverId);
  const lost = !connected;
  const elapsed = lost ? null : formatElapsed(state.since, now);
  const statusText = lost
    ? t("board.status.disconnected")
    : t(state.status.key, state.status.values);
  return {
    state,
    tone: lost ? ("idle" as const) : state.tone,
    line: elapsed ? `${statusText} · ${t(elapsed.key, elapsed.values)}` : statusText,
  };
}

interface JobHeaderProps {
  agent: Agent;
  projectName: string | null;
  view: JobView;
  compact: boolean;
  /** Half of a split window: only what cannot be reached from the tab stays. */
  narrow: boolean;
  onToggleView: () => void;
  onOpenFolder: (() => void) | null;
  onOpenTerminal: () => void;
  onSecondAttempt: (() => void) | null;
  attemptBusy: boolean;
}

/** Where the job lives: its project, the plan it is part of, and its branch. */
function useJobPlace(agent: Agent, projectName: string | null) {
  const { t } = useTranslation();
  const part = readPart(agent.labels);
  const planTitle = agent.labels[PLAN_LABELS.planTitle];
  const partText = part
    ? t(planTitle ? "board.job.partOfPlan" : "board.job.partOf", {
        index: part.index,
        total: part.total,
        plan: planTitle ?? "",
      })
    : null;
  return {
    where: [projectName, partText].filter(Boolean).join(" · "),
    branch: agent.projectPlacement?.checkout.currentBranch ?? null,
  };
}

/** The attempt group a job shares with another agent, once both attempts exist. */
export function useAttemptGroup(agent: Agent | null): string | null {
  return useSessionStore((state) => {
    const group = agent ? readAttempt(agent.labels)?.group : undefined;
    if (!group || !agent) return null;
    for (const other of state.sessions[agent.serverId]?.agents.values() ?? []) {
      if (
        other.id !== agent.id &&
        !other.archivedAt &&
        readAttempt(other.labels)?.group === group
      ) {
        return group;
      }
    }
    return null;
  });
}

function useStopJob(agent: Agent) {
  const client = useHostRuntimeClient(agent.serverId);
  return useCallback(() => void client?.cancelAgent(agent.id), [agent.id, client]);
}

/**
 * The back arrow on a job, its Review and its comparison returns to the page the job was opened
 * from, such as Jobs or a project's board, and to the Board when there is none.
 */
export function leaveJob(): void {
  if (router.canGoBack()) router.back();
  else router.navigate(buildBoardRoute());
}

function CompactJobHeader({ agent, projectName }: JobHeaderProps) {
  const { t } = useTranslation();
  const { state, tone, line } = useJobStatus(agent);
  const { where, branch } = useJobPlace(agent, projectName);
  const stop = useStopJob(agent);
  const working = state.column === "working" || state.column === "needs-you";
  return (
    <>
      <CompactHeader
        navigation="back"
        onBack={leaveJob}
        title={agent.title?.trim() || t("board.newJob")}
      />
      <View style={styles.compactMeta}>
        <ToneMark tone={tone} serverId={agent.serverId} />
        <Text numberOfLines={1} style={styles.meta}>
          {[line, where, branch].filter(Boolean).join(" · ")}
        </Text>
        {working ? <PillButton label={t("board.job.stop")} icon="stop" onPress={stop} /> : null}
      </View>
    </>
  );
}

function JobHeaderActions({
  agent,
  view,
  narrow,
  onToggleView,
  onOpenFolder,
  onOpenTerminal,
  onSecondAttempt,
  attemptBusy,
}: JobHeaderProps) {
  const { t } = useTranslation();
  const { state } = useJobStatus(agent);
  const stop = useStopJob(agent);
  const working = state.column === "working" || state.column === "needs-you";
  const details = view === "details" && !narrow;
  const openReview = useCallback(
    () => router.navigate(buildHostReviewRoute(agent.serverId, agent.id)),
    [agent.id, agent.serverId],
  );
  const attemptGroup = useAttemptGroup(agent);
  const compare = useCallback(() => {
    if (attemptGroup) router.navigate(buildHostCompareRoute(agent.serverId, attemptGroup));
  }, [agent.serverId, attemptGroup]);
  return (
    <View style={styles.actions}>
      {!details && !narrow && onOpenFolder ? (
        <PillButton label={t("board.job.openFolder")} icon="external" onPress={onOpenFolder} />
      ) : null}
      {details || narrow ? null : (
        <PillButton label={t("board.job.openTerminal")} icon="terminal" onPress={onOpenTerminal} />
      )}
      {attemptGroup ? (
        <PillButton label={t("job.compare.open")} icon="columns" onPress={compare} />
      ) : null}
      {details && onSecondAttempt ? (
        <PillButton
          label={t("job.header.secondAttempt")}
          icon="columns"
          onPress={onSecondAttempt}
          busy={attemptBusy}
          testID="job-second-attempt"
        />
      ) : null}
      {working ? (
        <PillButton label={t("board.job.stop")} icon="stop" onPress={stop} testID="job-stop" />
      ) : null}
      {state.column === "review" ? (
        <PillButton
          variant="primary"
          label={t("review.job.reviewChanges")}
          icon="review"
          onPress={openReview}
          testID="job-review"
        />
      ) : null}
      {narrow ? null : (
        <PressHighlight
          accessibilityRole="button"
          accessibilityLabel={t(details ? "job.header.showWork" : "job.header.showDetails")}
          accessibilityState={details ? SELECTED : UNSELECTED}
          onPress={onToggleView}
          style={[styles.toggle, details && styles.toggleOn]}
          testID="job-view-toggle"
        >
          <JobIcon name="panel" size={16} tone={details ? "foreground" : "secondary"} />
        </PressHighlight>
      )}
    </View>
  );
}

/**
 * The top of a job: its name and state, where it lives (project, part of a plan, branch), and the
 * actions for the view it is in.
 */
export function JobHeader(props: JobHeaderProps) {
  const { t } = useTranslation();
  const { agent, projectName } = props;
  const { tone, line } = useJobStatus(agent);
  const { where, branch } = useJobPlace(agent, projectName);
  if (props.compact) return <CompactJobHeader {...props} />;
  return (
    <View style={styles.header} testID="job-header">
      <PressHighlight
        accessibilityRole="button"
        accessibilityLabel={t("board.job.back")}
        onPress={leaveJob}
        style={styles.back}
      >
        <JobIcon name="back" size={18} tone="foreground" />
      </PressHighlight>
      <View style={styles.headerText}>
        <View style={styles.titleRow}>
          <Text numberOfLines={1} style={styles.title}>
            {agent.title?.trim() || t("board.newJob")}
          </Text>
          <View style={styles.status}>
            <ToneMark tone={tone} serverId={agent.serverId} />
            <Text numberOfLines={1} style={styles.statusText}>
              {line}
            </Text>
          </View>
        </View>
        <View style={styles.metaRow}>
          {where ? (
            <Text numberOfLines={1} style={styles.meta}>
              {branch ? `${where} ·` : where}
            </Text>
          ) : null}
          {branch ? <JobIcon name="branch" size={13} tone="muted" /> : null}
          {branch ? (
            <Text numberOfLines={1} style={styles.branch} dataSet={CODE_SURFACE_DATASET}>
              {branch}
            </Text>
          ) : null}
        </View>
      </View>
      <JobHeaderActions {...props} />
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  header: {
    height: 72,
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingHorizontal: 24,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  back: {
    width: 32,
    height: 32,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  headerText: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minWidth: 0,
  },
  title: {
    flexShrink: 1,
    fontSize: 18 * theme.textScale,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  status: {
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  statusText: {
    fontSize: 12.5 * theme.textScale,
    color: theme.colors.foregroundSecondary,
  },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minWidth: 0,
  },
  branch: {
    flexShrink: 1,
    fontSize: 12 * theme.textScale,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foregroundMuted,
  },
  meta: {
    flexShrink: 1,
    fontSize: 12.5 * theme.textScale,
    color: theme.colors.foregroundMuted,
  },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  toggle: {
    width: 30,
    height: 30,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  toggleOn: {
    backgroundColor: theme.colors.surfaceCardHover,
  },
  compactMeta: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingHorizontal: theme.spacing[4],
    paddingBottom: theme.spacing[2],
    minHeight: 36,
  },
}));
