import { router, usePathname } from "expo-router";
import { useCallback, useEffect } from "react";
import { create } from "zustand";
import { useKeyboardActionHandler } from "@/hooks/use-keyboard-action-handler";
import type { KeyboardActionId } from "@/keyboard/keyboard-action-dispatcher";
import { buildBoardRoute } from "@/utils/host-routes";
import type { BoardJob } from "@/board/board-model";
import { openJobDetails } from "@/board/job-header";
import { useBoard } from "@/board/use-board";

/** Set when the plan shortcut asks the board to open the planner; the board clears it. */
export const usePlannerRequest = create<{ pending: boolean; set: (pending: boolean) => void }>()(
  (set) => ({ pending: false, set: (pending) => set({ pending }) }),
);

const PLAN_ACTIONS: readonly KeyboardActionId[] = ["ganger.plan"];
const QUESTION_ACTIONS: readonly KeyboardActionId[] = ["ganger.question.next"];
const STOP_ACTIONS: readonly KeyboardActionId[] = ["ganger.job.stop"];
const JOB_PATH = /\/job\/([^/?#]+)/;

/**
 * The job waiting for an answer that comes after the one on screen, oldest first and round
 * again, so pressing the key again walks through every question.
 */
export function nextWaitingJob(
  waiting: readonly Pick<BoardJob, "agentId">[],
  openAgentId: string | null,
): string | null {
  const ids = waiting.flatMap((job) => (job.agentId ? [job.agentId] : []));
  if (ids.length === 0) return null;
  const index = openAgentId ? ids.indexOf(openAgentId) : -1;
  return ids[(index + 1) % ids.length] ?? null;
}

/**
 * Ganger's own shortcuts that work from anywhere: plan a goal, and answer the next question.
 * Mounted once at the app root.
 */
export function JobShortcutsHost(): null {
  const pathname = usePathname();
  const board = useBoard();
  const requestPlanner = usePlannerRequest((state) => state.set);
  const plan = useCallback(() => {
    requestPlanner(true);
    if (!pathname.startsWith("/board")) router.navigate(buildBoardRoute());
    return true;
  }, [pathname, requestPlanner]);
  const waiting = board.columns["needs-you"];
  const answerNext = useCallback(() => {
    const open = JOB_PATH.exec(pathname)?.[1];
    const next = nextWaitingJob(waiting, open ? decodeURIComponent(open) : null);
    const job = waiting.find((entry) => entry.agentId === next);
    if (!job?.agentId) return false;
    openJobDetails(job.serverId, job.agentId);
    return true;
  }, [pathname, waiting]);
  useKeyboardActionHandler({
    handlerId: "ganger-plan-global",
    actions: PLAN_ACTIONS,
    enabled: true,
    priority: 0,
    handle: plan,
  });
  useKeyboardActionHandler({
    handlerId: "ganger-question-next-global",
    actions: QUESTION_ACTIONS,
    enabled: waiting.length > 0,
    priority: 0,
    handle: answerNext,
  });
  return null;
}

/** Opens the planner on the board when the plan shortcut asked for it. */
export function usePlannerShortcut(openPlanner: () => void): void {
  const pending = usePlannerRequest((state) => state.pending);
  const clear = usePlannerRequest((state) => state.set);
  useEffect(() => {
    if (!pending) return;
    clear(false);
    openPlanner();
  }, [clear, openPlanner, pending]);
}

/** The stop shortcut stops the job on screen while its agent works. */
export function useStopJobShortcut(agentId: string, working: boolean, stop: () => void): void {
  const handle = useCallback(() => {
    stop();
    return true;
  }, [stop]);
  useKeyboardActionHandler({
    handlerId: `ganger-job-stop-${agentId}`,
    actions: STOP_ACTIONS,
    enabled: working,
    priority: 100,
    handle,
  });
}
