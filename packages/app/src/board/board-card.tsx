import { router } from "expo-router";
import { memo, useCallback, useEffect, useState } from "react";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { Button } from "@/components/ui/button";
import { PressHighlight } from "@/components/ui/press-highlight";
import { formatElapsed, type BoardJob, type BoardTone } from "@/board/board-model";
import { describeJobActivity, type JobActivity } from "@/board/job-activity";
import { canMergeJob } from "@/board/merge";
import { getHostRuntimeStore, useHostRuntimeClient } from "@/runtime/host-runtime";
import { useSessionStore } from "@/stores/session-store";
import { useWorkspace } from "@/stores/session-store-hooks";
import { useToast } from "@/contexts/toast-api-context";
import { confirmDialog } from "@/utils/confirm-dialog";
import { buildHostJobRoute } from "@/utils/host-routes";

export function ToneDot({ tone }: { tone: BoardTone }) {
  return <View style={[styles.dot, styles.dotTone(tone)]} />;
}

/** A quarter arc that marks a job an agent is working on. */
export function WorkingRing() {
  return <View style={styles.ring} />;
}

function useJobQuestion(serverId: string, agentId: string | null): string | null {
  return useSessionStore((state) => {
    if (!agentId) return null;
    const request = state.sessions[serverId]?.agents.get(agentId)?.pendingPermissions[0];
    if (!request) return null;
    return request.description?.trim() || request.title?.trim() || null;
  });
}

function describeMeta(job: BoardJob): string {
  const parts = [job.projectName ?? null];
  if (job.part) parts.push(`part ${job.part.index} of ${job.part.total}`);
  return parts.filter(Boolean).join(" · ");
}

function MergeButton({ job }: { job: BoardJob }) {
  const workspace = useWorkspace(job.serverId, job.workspaceId);
  const client = useHostRuntimeClient(job.serverId);
  const toast = useToast();
  const [merging, setMerging] = useState(false);
  const merge = useCallback(async () => {
    if (!client || !workspace) return;
    const confirmed = await confirmDialog({
      title: "Merge this job?",
      message: `The changes on this job's branch go into ${workspace.projectDisplayName}.`,
      confirmLabel: "Merge",
    });
    if (!confirmed) return;
    setMerging(true);
    try {
      const result = await client.checkoutMerge(workspace.workspaceDirectory, {
        strategy: "merge",
      });
      if (result.error) throw new Error(result.error.message);
      toast.show("Merged");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to merge");
    } finally {
      setMerging(false);
    }
  }, [client, toast, workspace]);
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
      Merge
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
  const running = job.column === "working";
  const wanted = job.kind === "agent" && (running || job.column === "review");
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

export const BoardCard = memo(function BoardCard({ job, now }: { job: BoardJob; now: Date }) {
  const [hovered, setHovered] = useState(false);
  const question = useJobQuestion(job.serverId, job.agentId);
  const elapsed = job.kind === "agent" ? formatElapsed(job.since, now) : null;
  const activity = useJobActivity(job);
  const statusText = activity?.text ?? job.statusText;
  const tone = activity?.tone ?? job.tone;
  const open = useCallback(() => {
    if (job.agentId) router.navigate(buildHostJobRoute(job.serverId, job.agentId));
  }, [job.agentId, job.serverId]);
  const handleHoverIn = useCallback(() => setHovered(true), []);
  const handleHoverOut = useCallback(() => setHovered(false), []);
  return (
    <PressHighlight
      accessibilityRole="link"
      accessibilityLabel={job.title}
      disabled={!job.agentId}
      onPress={open}
      onHoverIn={handleHoverIn}
      onHoverOut={handleHoverOut}
      style={[styles.card, hovered && styles.cardHovered]}
      testID="board-card"
    >
      <View style={styles.cardHeading}>
        <Text style={styles.cardTitle}>{job.title}</Text>
        <Text numberOfLines={1} style={styles.cardMeta}>
          {describeMeta(job)}
        </Text>
      </View>
      {job.column === "needs-you" && question ? (
        <Text style={styles.cardQuestion}>{question}</Text>
      ) : null}
      <View style={styles.statusRow}>
        {tone === "running" ? <WorkingRing /> : <ToneDot tone={tone} />}
        <Text
          numberOfLines={1}
          style={[styles.statusText, job.column === "needs-you" && styles.statusTextDanger]}
        >
          {statusText}
        </Text>
        {elapsed ? <Text style={styles.elapsed}>{elapsed}</Text> : null}
      </View>
      {job.column === "needs-you" ? (
        <Button variant="default" size="sm" onPress={open} style={styles.cardButton}>
          Answer
        </Button>
      ) : null}
      {job.column === "review" ? <MergeButton job={job} /> : null}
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
  ring: {
    width: 13,
    height: 13,
    borderRadius: theme.borderRadius.full,
    borderWidth: 2.5,
    borderColor: theme.colors.surface3,
    borderTopColor: theme.colors.statusDotRunning,
    transform: [{ rotate: "45deg" }],
    flexShrink: 0,
  },
  card: {
    gap: 10,
    paddingTop: theme.spacing[3.5],
    paddingHorizontal: theme.spacing[3.5],
    paddingBottom: 13,
    borderRadius: 10,
    backgroundColor: theme.colors.surface2,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  cardHovered: {
    backgroundColor: theme.colors.surface3,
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
    fontSize: 13,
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
    fontSize: 12.5,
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
