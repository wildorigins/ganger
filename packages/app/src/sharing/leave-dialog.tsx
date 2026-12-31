import { useCallback, useMemo, useState } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import { create } from "zustand";
import type { BoardJob } from "@/board/board-model";
import { useBoard } from "@/board/use-board";
import { AdaptiveModalSheet, type SheetHeader } from "@/components/adaptive-modal-sheet";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/contexts/toast-api-context";
import { isLocalProvider } from "@/jobs/jobs-model";
import { WEIGHT_MEDIUM } from "@/shell/frame-type";
import type { LinkedPc } from "./sharing-model";
import { useMoveJob, useSharing } from "./use-sharing";

type Leaving = (() => void) | null;

const useLeaveStore = create<{ resume: Leaving }>(() => ({ resume: null }));

/** Asks which unfinished jobs to take before this PC goes, then calls `resume` either way. */
export function askBeforeLeaving(resume: () => void): void {
  useLeaveStore.setState({ resume });
}

/** Jobs this PC still has to do something for, and the PC that could take them. */
export function useJobsToTake(): { jobs: BoardJob[]; to: LinkedPc & { serverId: string } } | null {
  const sharing = useSharing();
  const { columns } = useBoard();
  return useMemo(() => {
    const peer = sharing?.peers.find((entry) => entry.online && entry.serverId);
    if (!peer?.serverId) return null;
    const jobs = [...columns.working, ...columns["needs-you"]].filter(
      (job) => job.agentId && job.place?.pc.here && !job.place.move && !job.attemptGroup,
    );
    return jobs.length > 0 ? { jobs, to: { ...peer, serverId: peer.serverId, here: false } } : null;
  }, [columns, sharing]);
}

function usesThisPcsModel(job: BoardJob): boolean {
  return job.providers.some(isLocalProvider);
}

function JobToTake({
  job,
  taken,
  busy,
  onChange,
}: {
  job: BoardJob;
  taken: boolean;
  busy: boolean;
  onChange: (key: string, taken: boolean) => void;
}) {
  const { t } = useTranslation();
  const change = useCallback((value: boolean) => onChange(job.key, value), [job.key, onChange]);
  let detail = job.projectName ?? "";
  if (usesThisPcsModel(job)) detail = t("sharing.leave.needsModel");
  else if (job.column === "needs-you") detail = t("sharing.leave.waiting");
  const title = job.title || t("board.newJob");
  return (
    <View style={styles.row}>
      <View style={styles.lines}>
        <Text numberOfLines={1} style={styles.title}>
          {title}
        </Text>
        <Text numberOfLines={1} style={styles.detail}>
          {detail}
        </Text>
      </View>
      <Switch
        value={taken}
        onValueChange={change}
        disabled={busy}
        accessibilityLabel={title}
        testID={`leave-take-${job.agentId}`}
      />
    </View>
  );
}

function TakeWork({
  jobs,
  to,
  onDone,
}: {
  jobs: BoardJob[];
  to: LinkedPc & { serverId: string };
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const sharing = useSharing();
  const { move } = useMoveJob();
  // The jobs as they were when asked: one that moves leaves the board, but stays in this list.
  const [listed] = useState(jobs);
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const change = useCallback(
    (key: string, taken: boolean) => setPicked((before) => ({ ...before, [key]: taken })),
    [],
  );
  const isTaken = useCallback(
    (job: BoardJob) => picked[job.key] ?? !usesThisPcsModel(job),
    [picked],
  );
  const chosen = useMemo(() => listed.filter(isTaken), [isTaken, listed]);
  const take = useCallback(async () => {
    setBusy(true);
    const moved = await Promise.all(
      chosen.map((job) => move({ agentId: job.agentId ?? "", serverId: job.serverId }, to)),
    );
    setBusy(false);
    const count = moved.filter(Boolean).length;
    // A job that could not go is still here, so the PC stays on and the error stays on screen.
    if (count < chosen.length) return;
    if (count > 0) {
      const key = count === 1 ? "sharing.leave.doneOne" : "sharing.leave.doneMany";
      toast.show(t(key, { count, name: to.name }));
    }
    onDone();
  }, [chosen, move, onDone, t, to, toast]);
  const start = useCallback(() => void take(), [take]);
  const header = useMemo<SheetHeader>(() => ({ title: t("sharing.leave.title") }), [t]);
  const cancel = useCallback(() => useLeaveStore.setState({ resume: null }), []);
  let takeLabel = t("sharing.leave.takeNone");
  if (chosen.length === 1) takeLabel = t("sharing.leave.takeOne");
  else if (chosen.length > 1) takeLabel = t("sharing.leave.takeMany", { count: chosen.length });
  return (
    <AdaptiveModalSheet
      header={header}
      visible
      onClose={cancel}
      testID="leave-dialog"
      desktopMaxWidth={480}
      footer={
        <>
          <Button variant="outline" onPress={cancel} disabled={busy} testID="leave-not-now">
            {t("sharing.leave.notNow")}
          </Button>
          <Button onPress={start} loading={busy} testID="leave-take">
            {takeLabel}
          </Button>
        </>
      }
    >
      <Text style={styles.detail}>
        {t(listed.length === 1 ? "sharing.leave.unfinishedOne" : "sharing.leave.unfinishedMany", {
          count: listed.length,
          here: sharing?.self.name ?? "",
          name: to.name,
        })}
      </Text>
      <View style={styles.list}>
        {listed.map((job) => (
          <JobToTake key={job.key} job={job} taken={isTaken(job)} busy={busy} onChange={change} />
        ))}
      </View>
    </AdaptiveModalSheet>
  );
}

export function LeaveDialog() {
  const resume = useLeaveStore((store) => store.resume);
  const work = useJobsToTake();
  const done = useCallback(() => {
    useLeaveStore.setState({ resume: null });
    resume?.();
  }, [resume]);
  const [asked, setAsked] = useState<typeof work>(null);
  // Kept while the dialog is open, since every job that moves leaves this PC's list.
  if (resume && !asked && work) setAsked(work);
  if (!resume && asked) setAsked(null);
  if (!resume || !asked) return null;
  return <TakeWork jobs={asked.jobs} to={asked.to} onDone={done} />;
}

const styles = StyleSheet.create((theme) => ({
  list: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  row: {
    minHeight: 56,
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingVertical: 9,
    paddingHorizontal: 14,
  },
  lines: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  title: {
    fontSize: 13.5 * theme.textScale,
    fontWeight: WEIGHT_MEDIUM,
    color: theme.colors.foreground,
  },
  detail: {
    fontSize: 12.5 * theme.textScale,
    lineHeight: 18 * theme.textScale,
    color: theme.colors.foregroundSecondary,
  },
}));
