import { useCallback, useLayoutEffect, useRef } from "react";
import { Text, View, type GestureResponderEvent } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import { formatClock } from "@/board/job-usage";
import { Button } from "@/components/ui/button";
import { PressHighlight } from "@/components/ui/press-highlight";
import { move } from "@/motion/move";
import { SPRINGS, springCurve } from "@/motion/springs";
import { WorkMark } from "@/motion/work-mark";
import { PcIcon } from "./pc-icon";
import type { JobPlace, MoveStep } from "./sharing-model";
import { openJobPlace, useMoveJob, useSharingStore } from "./use-sharing";

/** What a card says while its job is on its way to another PC. */
export function MoveProgress({ step }: { step: MoveStep }) {
  const { t } = useTranslation();
  const bar = useRef<View>(null);
  const shown = useRef(step.percent);
  useLayoutEffect(() => {
    const from = shown.current;
    shown.current = step.percent;
    if (from === step.percent) return;
    const width = [`${from}%`, `${step.percent}%`];
    move(bar.current, { width }, springCurve(SPRINGS.page));
  }, [step.percent]);
  return (
    <View style={styles.progress} testID="job-move-progress">
      <View style={styles.progressText}>
        <WorkMark working rest="idle" size={14}>
          {null}
        </WorkMark>
        <Text numberOfLines={1} style={styles.step}>
          {t(step.text.key, step.text.values)}
        </Text>
      </View>
      <View
        style={styles.track}
        role="progressbar"
        aria-valuenow={step.percent}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <View ref={bar} style={[styles.fill, { width: `${step.percent}%` }]} />
      </View>
    </View>
  );
}

/** The foot of a card whose job is on another PC: where it is, and the way to have it here. */
export function CardPlace({
  place,
  serverId,
  agentId,
}: {
  place: JobPlace;
  serverId: string;
  agentId: string | null;
}) {
  const { t } = useTranslation();
  const self = useSharingStore((store) => store.state?.self);
  const { moveJob, carryOn } = useMoveJob();
  const { action, copyAt, pc } = place;
  const fetchJob = useCallback(
    (event: GestureResponderEvent) => {
      event.stopPropagation();
      if (!agentId || !self) return;
      if (action === "bring") void moveJob({ agentId, serverId }, self);
      else void carryOn({ agentId, serverId });
    },
    [action, agentId, carryOn, moveJob, self, serverId],
  );
  const open = useCallback(
    (event: GestureResponderEvent) => {
      event.stopPropagation();
      if (agentId) openJobPlace(agentId);
    },
    [agentId],
  );
  if (place.move) return <MoveProgress step={place.move} />;
  if (pc.here) return null;
  const label =
    !pc.online && copyAt
      ? t("sharing.card.copyFrom", { time: formatClock(new Date(copyAt)) })
      : pc.name;
  return (
    <View style={styles.strip} testID="board-card-place">
      <PressHighlight
        accessibilityRole="button"
        accessibilityLabel={t("sharing.card.where", { name: pc.name })}
        disabled={!agentId}
        onPress={open}
        style={styles.where}
        testID="board-card-pc"
      >
        <PcIcon type={pc.type} size={14} />
        <Text numberOfLines={1} style={styles.name}>
          {label}
        </Text>
      </PressHighlight>
      {action ? (
        <Button variant="outline" size="sm" onPress={fetchJob} testID="board-card-fetch">
          {t(action === "bring" ? "sharing.card.bringHere" : "sharing.card.carryOnHere")}
        </Button>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  strip: {
    minHeight: 38,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    marginHorizontal: -theme.spacing[3.5],
    marginBottom: -13,
    paddingTop: 8,
    paddingBottom: 8,
    paddingLeft: 8,
    paddingRight: theme.spacing[3.5],
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
  },
  where: {
    flexShrink: 1,
    minWidth: 0,
    height: 26,
    paddingHorizontal: 6,
    borderRadius: 6,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  name: {
    flexShrink: 1,
    minWidth: 0,
    fontSize: 12.5 * theme.textScale,
    color: theme.colors.foregroundSecondary,
  },
  progress: {
    gap: 8,
  },
  progressText: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  step: {
    flex: 1,
    minWidth: 0,
    fontSize: 12.5 * theme.textScale,
    color: theme.colors.foregroundSecondary,
  },
  track: {
    height: 4,
    borderRadius: 2,
    overflow: "hidden",
    backgroundColor: theme.colors.surfaceCardHover,
  },
  fill: {
    height: 4,
    borderRadius: 2,
    backgroundColor: theme.colors.accent,
  },
}));
