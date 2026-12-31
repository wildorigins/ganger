import { ROUND_DATASET } from "@/styles/round";
import { useCallback, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { StyleSheet } from "react-native-unistyles";
import {
  JOB_ACTION_LEVELS,
  JOB_ACTIONS,
  type JobAction,
  type JobActionLevel,
  type JobCheckpoint,
  type JobState,
} from "@ganger/protocol/jobs";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { PressHighlight } from "@/components/ui/press-highlight";
import { PcIcon } from "@/sharing/pc-icon";
import { linkedPcs } from "@/sharing/sharing-model";
import { openJobPlace, useSharing } from "@/sharing/use-sharing";
import { JobIcon } from "@/board/job-icons";
import {
  formatClock,
  formatTokens,
  jobRunningMs,
  limitPercent,
  splitMinutes,
} from "@/board/job-usage";

function formatDuration(ms: number, t: TFunction): string {
  const { hours, minutes, total } = splitMinutes(ms);
  if (hours === 0) return t("job.duration.minutes", { count: total });
  return t("job.duration.hours", { hours, minutes });
}

export function describeCheckpoint(checkpoint: JobCheckpoint, t: TFunction): string {
  if (checkpoint.kind === "start") return t("job.details.start");
  if (checkpoint.kind === "restore") {
    return t("job.details.beforeGoingBack", { time: formatClock(new Date(checkpoint.label)) });
  }
  return checkpoint.label || t("job.details.changes");
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <View style={styles.stat}>
      <Text numberOfLines={1} style={styles.statValue}>
        {value}
      </Text>
      <Text numberOfLines={1} style={styles.statLabel}>
        {label}
      </Text>
    </View>
  );
}

function LevelValue({ level }: { level: JobActionLevel }) {
  const { t } = useTranslation();
  return (
    <View style={styles.level}>
      <View dataSet={ROUND_DATASET} style={[styles.levelDot, styles.levelTone(level)]} />
      <Text numberOfLines={1} style={styles.levelText}>
        {t(`job.details.levels.${level}`)}
      </Text>
    </View>
  );
}

function LevelOption({
  action,
  level,
  onChange,
}: {
  action: JobAction;
  level: JobActionLevel;
  onChange: (action: JobAction, level: JobActionLevel) => void;
}) {
  const { t } = useTranslation();
  const select = useCallback(() => onChange(action, level), [action, level, onChange]);
  return <DropdownMenuItem onSelect={select}>{t(`job.details.levels.${level}`)}</DropdownMenuItem>;
}

function PermissionRow({
  action,
  level,
  editing,
  onChange,
}: {
  action: JobAction;
  level: JobActionLevel;
  editing: boolean;
  onChange: (action: JobAction, level: JobActionLevel) => void;
}) {
  const { t } = useTranslation();
  return (
    <View style={styles.permissionRow} testID={`job-can-${action}`}>
      <Text numberOfLines={1} style={styles.permissionLabel}>
        {t(`job.details.actions.${action}`)}
      </Text>
      {editing ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            accessibilityLabel={t(`job.details.actions.${action}`)}
            style={styles.levelTrigger}
          >
            <LevelValue level={level} />
            <JobIcon name="chevron" size={12} tone="muted" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {JOB_ACTION_LEVELS.map((option) => (
              <LevelOption key={option} action={action} level={option} onChange={onChange} />
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <LevelValue level={level} />
      )}
    </View>
  );
}

function CheckpointRow({
  checkpoint,
  onRestore,
}: {
  checkpoint: JobCheckpoint;
  onRestore: (checkpoint: JobCheckpoint) => void;
}) {
  const { t } = useTranslation();
  const restore = useCallback(() => onRestore(checkpoint), [checkpoint, onRestore]);
  return (
    <View style={styles.checkpoint} testID="job-checkpoint">
      <View dataSet={ROUND_DATASET} style={styles.checkpointDot} />
      <Text style={styles.checkpointTime}>{formatClock(new Date(checkpoint.at))}</Text>
      <Text numberOfLines={1} style={styles.checkpointLabel}>
        {describeCheckpoint(checkpoint, t)}
      </Text>
      <PressHighlight
        accessibilityRole="button"
        accessibilityLabel={t("job.details.goBack")}
        onPress={restore}
        style={styles.rollBack}
        testID="job-checkpoint-restore"
      >
        <JobIcon name="rollBack" size={15} />
      </PressHighlight>
    </View>
  );
}

/** Which of the user's PCs the job runs on, and the way to move it. */
function JobPlaceSection({ agentId, serverId }: { agentId: string; serverId: string }) {
  const { t } = useTranslation();
  const sharing = useSharing();
  const open = useCallback(() => openJobPlace(agentId), [agentId]);
  const pc = sharing ? linkedPcs(sharing).find((entry) => entry.serverId === serverId) : undefined;
  if (!pc) return null;
  return (
    <View style={styles.section}>
      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>{t("sharing.panel.runsOn")}</Text>
        <PressHighlight
          accessibilityRole="button"
          onPress={open}
          style={styles.change}
          testID="job-place-open"
        >
          <Text style={styles.changeText}>{t("job.details.change")}</Text>
        </PressHighlight>
      </View>
      <View style={styles.pc}>
        <PcIcon type={pc.type} size={16} />
        <Text numberOfLines={1} style={styles.permissionLabel}>
          {pc.name}
        </Text>
      </View>
    </View>
  );
}

/**
 * The side panel of a job: what it has used and when it stops by itself, what it may do, and
 * the checkpoints to go back to.
 */
export function JobDetailsPanel({
  serverId,
  agentId,
  state,
  now,
  onChangeLevel,
  onRestore,
}: {
  serverId: string;
  agentId: string;
  state: JobState | null;
  now: Date;
  onChangeLevel: (action: JobAction, level: JobActionLevel) => void;
  onRestore: (checkpoint: JobCheckpoint) => void;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const toggleEditing = useCallback(() => setEditing((value) => !value), []);
  const checkpoints = state ? state.checkpoints.toReversed() : [];
  // The board clock ticks every half minute, so "Now" never reads earlier than the newest checkpoint.
  const latest = checkpoints[0] ? Date.parse(checkpoints[0].at) : 0;
  const nowTime = new Date(Math.max(now.getTime(), latest));
  let limitLine: string | null = null;
  if (state?.stopped) {
    limitLine = t(
      state.stopped.reason === "time" ? "job.details.stoppedTime" : "job.details.stoppedTokens",
    );
  } else if (state) {
    limitLine = t("job.details.stops", {
      minutes: state.limits.minutes,
      tokens: formatTokens(state.limits.tokens),
    });
  }
  return (
    <View style={styles.panel}>
      <ScrollView
        style={styles.panelScroll}
        contentContainerStyle={styles.panelContent}
        testID="job-details"
      >
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{t("job.details.title")}</Text>
          <View style={styles.stats}>
            <Stat
              value={state ? formatDuration(jobRunningMs(state, now), t) : "-"}
              label={t("job.details.running")}
            />
            <Stat
              value={state ? formatTokens(state.tokens) : "-"}
              label={t("job.details.tokens")}
            />
            <Stat
              value={state ? `${limitPercent(state, now)}%` : "-"}
              label={t("job.details.ofLimit")}
            />
          </View>
          {limitLine ? <Text style={styles.note}>{limitLine}</Text> : null}
        </View>
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>{t("job.details.canDo")}</Text>
            <PressHighlight
              accessibilityRole="button"
              onPress={toggleEditing}
              style={styles.change}
              testID="job-can-change"
            >
              <Text style={styles.changeText}>
                {t(editing ? "job.details.done" : "job.details.change")}
              </Text>
            </PressHighlight>
          </View>
          {state
            ? JOB_ACTIONS.map((action) => (
                <PermissionRow
                  key={action}
                  action={action}
                  level={state.permissions[action]}
                  editing={editing}
                  onChange={onChangeLevel}
                />
              ))
            : null}
        </View>
        <JobPlaceSection agentId={agentId} serverId={serverId} />
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{t("job.details.checkpoints")}</Text>
          {checkpoints.length > 0 ? (
            <>
              <View style={styles.checkpoint}>
                <View
                  dataSet={ROUND_DATASET}
                  style={[styles.checkpointDot, styles.checkpointNow]}
                />
                <Text style={styles.checkpointTime}>{formatClock(nowTime)}</Text>
                <Text numberOfLines={1} style={styles.checkpointLabel}>
                  {t("job.details.now")}
                </Text>
              </View>
              {checkpoints.map((checkpoint) => (
                <CheckpointRow key={checkpoint.id} checkpoint={checkpoint} onRestore={onRestore} />
              ))}
              <Text style={styles.note}>{t("job.details.note")}</Text>
            </>
          ) : (
            <Text style={styles.note}>{t("job.details.noCheckpoints")}</Text>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  panel: {
    width: 320,
    flexShrink: 0,
    borderLeftWidth: 1,
    borderLeftColor: theme.colors.border,
  },
  panelScroll: {
    flex: 1,
  },
  panelContent: {
    flexGrow: 1,
  },
  section: {
    gap: 6,
    paddingVertical: 16,
    paddingHorizontal: 18,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  sectionTitle: {
    fontSize: 13 * theme.textScale,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  stats: {
    flexDirection: "row",
    gap: 8,
    paddingTop: 4,
  },
  stat: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  statValue: {
    fontSize: 17 * theme.textScale,
    fontWeight: theme.fontWeight.semibold,
    fontVariant: ["tabular-nums"],
    color: theme.colors.foreground,
  },
  statLabel: {
    fontSize: 12 * theme.textScale,
    color: theme.colors.foregroundSecondary,
  },
  note: {
    fontSize: 12 * theme.textScale,
    lineHeight: 16,
    color: theme.colors.foregroundMuted,
  },
  change: {
    height: 28,
    justifyContent: "center",
    paddingHorizontal: 10,
    marginRight: -10,
    borderRadius: 6,
  },
  changeText: {
    fontSize: 12.5 * theme.textScale,
    color: theme.colors.accent,
  },
  pc: {
    height: 28,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  permissionRow: {
    height: 34,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  permissionLabel: {
    flexShrink: 1,
    fontSize: 13 * theme.textScale,
    color: theme.colors.foreground,
  },
  level: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  levelDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  levelTone: (level: JobActionLevel) => ({
    backgroundColor: {
      allowed: theme.colors.statusDotSuccess,
      ask: theme.colors.statusDotWarning,
      never: theme.colors.statusDotDanger,
    }[level],
  }),
  levelText: {
    fontSize: 13 * theme.textScale,
    color: theme.colors.foregroundSecondary,
  },
  levelTrigger: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 28,
    paddingHorizontal: 8,
    marginRight: -8,
    borderRadius: 6,
    backgroundColor: theme.colors.surfaceCardHover,
  },
  checkpoint: {
    height: 36,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  checkpointDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 2,
    borderColor: theme.colors.foregroundMuted,
  },
  checkpointNow: {
    borderWidth: 0,
    backgroundColor: theme.colors.accent,
  },
  checkpointTime: {
    width: 38,
    fontSize: 12 * theme.textScale,
    fontVariant: ["tabular-nums"],
    color: theme.colors.foregroundMuted,
  },
  checkpointLabel: {
    flex: 1,
    minWidth: 0,
    fontSize: 13 * theme.textScale,
    color: theme.colors.foreground,
  },
  rollBack: {
    width: 28,
    height: 28,
    borderRadius: 6,
    alignItems: "center",
    justifyContent: "center",
  },
}));
