import { isNetworkRequest } from "@ganger/protocol/network-request";
import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import { useLook } from "@/appearance/look-context";
import { describeJobStep } from "@/board/job-timeline";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { Presence } from "@/motion/presence";
import { Shine } from "@/motion/roll";
import { WorkingTerminalSpinner, WorkingWheel } from "@/motion/wheel";
import { useHostRuntimeIsConnected } from "@/runtime/host-runtime";
import type { Agent } from "@/stores/session-store";
import type { StreamItem } from "@/types/stream";

/** Longer than this without a word, a step or a line of output is worth saying. */
const QUIET_AFTER_S = 30;

export function formatSeconds(seconds: number): string {
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

function secondsSince(time: number): number {
  return Math.max(0, Math.floor((Date.now() - time) / 1000));
}

/** How long the turn has taken, and how long since the chat last had anything new. */
function useTurnClock(startedAt: Date | null, items: readonly StreamItem[]) {
  const visible = useRetainedPanelActive();
  const newestAt = useRef<number | null>(null);
  const [elapsed, setElapsed] = useState<number | null>(null);
  const [quiet, setQuiet] = useState(0);
  useEffect(() => {
    // Opened part way through, the last message is the last thing that happened.
    const opened = Math.max(items.at(-1)?.timestamp.getTime() ?? 0, startedAt?.getTime() ?? 0);
    newestAt.current = newestAt.current === null && opened > 0 ? opened : Date.now();
    setQuiet(secondsSince(newestAt.current));
  }, [items, startedAt]);
  useEffect(() => {
    if (!visible) return;
    const tick = () => {
      setElapsed(startedAt ? secondsSince(startedAt.getTime()) : null);
      setQuiet(newestAt.current === null ? 0 : secondsSince(newestAt.current));
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [startedAt, visible]);
  return {
    elapsed: elapsed === null ? null : formatSeconds(elapsed),
    quiet: quiet >= QUIET_AFTER_S ? formatSeconds(quiet) : null,
  };
}

function WorkingLine({ agent, items }: { agent: Agent; items: readonly StreamItem[] }) {
  const { t } = useTranslation();
  const terminal = useLook() === "terminal";
  const step = describeJobStep(items);
  const startedAt = agent.turn.phase === "open" ? agent.turn.startedAt : null;
  const { elapsed, quiet } = useTurnClock(startedAt, items);
  const words = t(step.key, { name: step.name });
  const quietText = quiet ? t("job.chat.step.quiet", { time: quiet }) : null;
  if (terminal) {
    const hint = [elapsed, quietText, t("job.chat.escToStop")].filter(Boolean).join(" · ");
    return (
      <View style={styles.row} testID="job-activity">
        <WorkingTerminalSpinner kind="star" />
        <Text numberOfLines={1} style={[styles.terminalText, styles.words]}>
          <Shine text={`${words.replace(/[.…]+$/, "")}…`} />
        </Text>
        <Text numberOfLines={1} style={[styles.terminalText, styles.faint]}>{`(${hint})`}</Text>
      </View>
    );
  }
  return (
    <View style={styles.row} testID="job-activity">
      <WorkingWheel />
      <Text numberOfLines={1} style={[styles.text, styles.words]}>
        <Shine text={words} />
      </Text>
      {elapsed ? (
        <Text style={[styles.text, styles.faint]}>
          {[elapsed, quietText].filter(Boolean).join(" · ")}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * What the agent is doing now, under everything it has done. When its host is out of reach that is
 * not known, so the wheel goes and the line says why. A host that shuts down first reports its
 * agents as closed, so this does not wait for one to look busy.
 */
export function StatusLine({ agent, items }: { agent: Agent; items: readonly StreamItem[] }) {
  const { t } = useTranslation();
  const terminal = useLook() === "terminal";
  const connected = useHostRuntimeIsConnected(agent.serverId);
  const working = agent.status === "running" && agent.pendingPermissions.every(isNetworkRequest);
  return (
    <Presence show={working || !connected}>
      {connected ? (
        <WorkingLine agent={agent} items={items} />
      ) : (
        <View style={styles.row} testID="job-activity">
          <Text style={terminal ? styles.terminalText : styles.text}>
            {t("job.chat.step.disconnected")}
          </Text>
        </View>
      )}
    </Presence>
  );
}

const styles = StyleSheet.create((theme) => ({
  row: {
    minHeight: 24,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  words: {
    flexShrink: 1,
    minWidth: 0,
  },
  text: {
    fontSize: 13 * theme.textScale,
    color: theme.colors.foregroundSecondary,
    fontVariant: ["tabular-nums"],
  },
  terminalText: {
    fontSize: 13 * theme.textScale,
    lineHeight: 21 * theme.textScale,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foregroundMuted,
  },
  faint: {
    flexShrink: 0,
    color: theme.colors.foregroundMuted,
  },
}));
