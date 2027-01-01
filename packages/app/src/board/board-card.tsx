import { router } from "expo-router";
import { memo, useCallback, useEffect, useState } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { StyleSheet } from "react-native-unistyles";
import { ProviderLogo } from "@/components/provider-logo";
import { Button } from "@/components/ui/button";
import { PressHighlight } from "@/components/ui/press-highlight";
import { useAppSettings } from "@/hooks/use-settings";
import type { BoardTone } from "@ganger/protocol/board";
import { describeJobActivity, type JobActivity } from "@ganger/protocol/job-activity";
import { describeQuestion, formatElapsed, type BoardJob } from "@/board/board-model";
import { agentNameFor } from "@ganger/protocol/agent-names";
import { WorkMark } from "@/motion/work-mark";
import { canMergeJob } from "@/board/merge";
import {
  getHostRuntimeStore,
  useHostRuntimeClient,
  useHostRuntimeIsConnected,
} from "@/runtime/host-runtime";
import { useSessionStore } from "@/stores/session-store";
import { ROUND_DATASET } from "@/styles/round";
import { useWorkspace } from "@/stores/session-store-hooks";
import { useToast } from "@/contexts/toast-api-context";
import { confirmDialog } from "@/utils/confirm-dialog";
import {
  buildBoardRoute,
  buildHostCompareRoute,
  buildHostJobRoute,
  buildHostReviewRoute,
} from "@/utils/host-routes";
import { CardPlace } from "@/sharing/card-place";
import { openJobPlace } from "@/sharing/use-sharing";
import { openJobDetails } from "@/board/job-header";

export function ToneDot({ tone }: { tone: BoardTone }) {
  return <View dataSet={ROUND_DATASET} style={[styles.dot, styles.dotTone(tone)]} />;
}

/**
 * Where a job stands: the wheel while its agent works, then the dot for what it came to. An agent
 * whose host is gone is not known to be working, so its wheel goes.
 */
export function ToneMark({ tone, serverId }: { tone: BoardTone; serverId: string }) {
  const connected = useHostRuntimeIsConnected(serverId);
  const shown = tone === "running" && !connected ? "idle" : tone;
  return (
    <WorkMark working={shown === "running"} rest={shown} size={14}>
      <ToneDot tone={shown} />
    </WorkMark>
  );
}

function useJobQuestion(serverId: string, agentId: string | null): string | null {
  const { t } = useTranslation();
  return useSessionStore((state) => {
    if (!agentId) return null;
    const request = state.sessions[serverId]?.agents.get(agentId)?.pendingPermissions[0];
    if (!request) return null;
    return describeQuestion(request, t);
  });
}

function describeMeta(job: BoardJob, t: TFunction): string {
  const parts = [job.projectName ?? null];
  if (job.part) parts.push(t("board.part", { index: job.part.index, total: job.part.total }));
  return parts.filter(Boolean).join(" · ");
}

function MergeButton({ job }: { job: BoardJob }) {
  const workspace = useWorkspace(job.serverId, job.workspaceId);
  const client = useHostRuntimeClient(job.serverId);
  const toast = useToast();
  const { t } = useTranslation();
  const [merging, setMerging] = useState(false);
  const merge = useCallback(async () => {
    if (!client || !workspace) return;
    const confirmed = await confirmDialog({
      title: t("board.merge.confirmTitle"),
      message: t("board.merge.confirmMessage", { project: workspace.projectDisplayName }),
      confirmLabel: t("board.merge.action"),
    });
    if (!confirmed) return;
    setMerging(true);
    try {
      const result = await client.checkoutMerge(workspace.workspaceDirectory, {
        strategy: "merge",
      });
      if (result.error) throw new Error(result.error.message);
      toast.show(t("board.merge.done"));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("board.merge.failed"));
    } finally {
      setMerging(false);
    }
  }, [client, t, toast, workspace]);
  const handleMerge = useCallback(() => void merge(), [merge]);
  if (!canMergeJob(workspace)) return null;
  return (
    <Button
      variant="outline"
      size="sm"
      loading={merging}
      onPress={handleMerge}
      style={styles.cardButton}
    >
      {t("board.merge.action")}
    </Button>
  );
}

const ACTIVITY_REFRESH_MS = 10_000;
const ACTIVITY_TAIL = 12;

/**
 * Reads the end of a job's timeline from the local daemon to say what its agent is doing. It looks
 * again when the agent reports activity, and every few seconds while it works.
 */
function useJobActivity(job: BoardJob): JobActivity | null {
  const [activity, setActivity] = useState<JobActivity | null>(null);
  // Only the agent's own turn is described from its timeline. While Ganger runs the project's
  // checks or the reviewer looks at the job, the agent is idle and its card says so instead.
  const running = job.status.key === "board.status.working";
  const finished = job.status.key === "board.status.finished";
  const wanted = job.kind === "agent" && !job.attemptGroup && (running || finished);
  useEffect(() => {
    if (!wanted || !job.agentId) {
      setActivity(null);
      return;
    }
    const agentId = job.agentId;
    let cancelled = false;
    const load = () => {
      const client = getHostRuntimeStore().getClient(job.serverId);
      if (!client) return;
      void client
        .fetchAgentTimeline(agentId, {
          direction: "tail",
          limit: ACTIVITY_TAIL,
          projection: "projected",
        })
        .then((page) => {
          if (cancelled) return null;
          setActivity(
            describeJobActivity(
              page.entries.map((entry) => entry.item),
              { running },
            ),
          );
          return null;
        })
        .catch(() => undefined);
    };
    load();
    const timer = running ? setInterval(load, ACTIVITY_REFRESH_MS) : null;
    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
    };
  }, [job.activityAt, job.agentId, job.serverId, running, wanted]);

  return activity;
}

/**
 * Opens a job where its next step is: two attempts on their comparison, a job waiting on you on
 * the panel where its request is answered, a finished one in Review, the rest on the job itself.
 * The Board's cards and the command palette both open jobs this way.
 */
export function openBoardJob(
  job: Pick<BoardJob, "agentId" | "attemptGroup" | "column" | "serverId" | "projectName">,
): void {
  if (!job.agentId) {
    router.navigate(buildBoardRoute(job.projectName));
    return;
  }
  if (job.attemptGroup) router.navigate(buildHostCompareRoute(job.serverId, job.attemptGroup));
  else if (job.column === "needs-you") openJobDetails(job.serverId, job.agentId);
  else if (job.column === "review")
    router.navigate(buildHostReviewRoute(job.serverId, job.agentId));
  else router.navigate(buildHostJobRoute(job.serverId, job.agentId));
}

/** Where the job stands: a dot or a wheel, the words, how long, and who works on it. */
function CardStatus({ job, now }: { job: BoardJob; now: Date }) {
  const { t } = useTranslation();
  const activity = useJobActivity(job);
  const connected = useHostRuntimeIsConnected(job.serverId);
  const elapsed = job.kind === "agent" ? formatElapsed(job.since, now) : null;
  let statusText = activity ? t(activity.text) : t(job.status.key, job.status.values);
  if (job.tone === "running" && !connected) statusText = t("board.status.disconnected");
  return (
    <View style={styles.statusRow}>
      <ToneMark tone={activity?.tone ?? job.tone} serverId={job.serverId} />
      <Text
        numberOfLines={1}
        style={[styles.statusText, job.column === "needs-you" && styles.statusTextDanger]}
      >
        {statusText}
      </Text>
      {elapsed ? <Text style={styles.elapsed}>{t(elapsed.key, elapsed.values)}</Text> : null}
      {job.providers.map((provider) => (
        <ProviderLogo
          key={provider}
          provider={provider}
          serverId={job.serverId}
          size={15}
          label={agentNameFor(provider, undefined)}
        />
      ))}
    </View>
  );
}

function CardAction({ job, onOpen }: { job: BoardJob; onOpen: () => void }) {
  const { t } = useTranslation();
  if (job.column === "needs-you") {
    return (
      <Button variant="default" size="sm" onPress={onOpen} style={styles.cardButton}>
        {t("board.answer")}
      </Button>
    );
  }
  return job.column === "review" && !job.attemptGroup ? <MergeButton job={job} /> : null;
}

export const BoardCard = memo(function BoardCard({ job, now }: { job: BoardJob; now: Date }) {
  const [hovered, setHovered] = useState(false);
  const { settings } = useAppSettings();
  const asked = useJobQuestion(job.serverId, job.agentId);
  // Compact cards leave the question to the job view (Settings, Appearance and keys).
  const question = settings.boardDensity !== "compact" && job.column === "needs-you" ? asked : null;
  const { t } = useTranslation();
  const { place } = job;
  const isOff = place?.pc.online === false;
  const isMoving = Boolean(place?.move);
  const title = job.title || t("board.newJob");
  const open = useCallback(() => {
    // There is nothing to open on a PC that is off, only the copy to carry on from.
    if (isOff && job.agentId) openJobPlace(job.agentId);
    else openBoardJob(job);
  }, [isOff, job]);
  const handleHoverIn = useCallback(() => setHovered(true), []);
  const handleHoverOut = useCallback(() => setHovered(false), []);
  return (
    <PressHighlight
      accessibilityRole="link"
      accessibilityLabel={title}
      disabled={!job.agentId}
      onPress={open}
      onHoverIn={handleHoverIn}
      onHoverOut={handleHoverOut}
      style={[styles.card, hovered && styles.cardHovered]}
      testID="board-card"
    >
      <View style={styles.cardHeading}>
        <Text style={styles.cardTitle}>{title}</Text>
        <Text numberOfLines={1} style={styles.cardMeta}>
          {describeMeta(job, t)}
        </Text>
      </View>
      {question ? <Text style={styles.cardQuestion}>{question}</Text> : null}
      {isMoving ? null : <CardStatus job={job} now={now} />}
      {isMoving || isOff ? null : <CardAction job={job} onOpen={open} />}
      {place ? <CardPlace job={job} place={place} /> : null}
    </PressHighlight>
  );
});

const styles = StyleSheet.create((theme) => ({
  dot: {
    width: 8,
    height: 8,
    borderRadius: theme.borderRadius.full,
    flexShrink: 0,
  },
  dotTone: (tone: BoardTone) => ({
    backgroundColor: {
      idle: theme.colors.foregroundMuted,
      running: theme.colors.statusDotRunning,
      danger: theme.colors.statusDotDanger,
      warning: theme.colors.statusDotWarning,
      success: theme.colors.statusDotSuccess,
    }[tone],
  }),
  card: {
    gap: 10,
    paddingTop: theme.spacing[3.5],
    paddingHorizontal: theme.spacing[3.5],
    paddingBottom: 13,
    borderRadius: 10,
    backgroundColor: theme.colors.surfaceCard,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  cardHovered: {
    backgroundColor: theme.colors.surfaceCardHover,
  },
  cardHeading: {
    gap: theme.spacing[1],
    minWidth: 0,
  },
  cardTitle: {
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.medium,
    lineHeight: 19,
    color: theme.colors.foreground,
  },
  cardMeta: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
  },
  cardQuestion: {
    fontSize: 13 * theme.textScale,
    lineHeight: 19.5,
    color: theme.colors.foregroundSecondary,
  },
  statusRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  statusText: {
    flex: 1,
    minWidth: 0,
    fontSize: 12.5 * theme.textScale,
    color: theme.colors.foregroundSecondary,
  },
  statusTextDanger: {
    color: theme.colors.statusDotDanger,
  },
  elapsed: {
    flexShrink: 0,
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
    fontVariant: ["tabular-nums"],
  },
  cardButton: {
    alignSelf: "flex-start",
  },
}));
