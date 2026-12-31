import { useEffect, useMemo, useState } from "react";
import { useAggregatedAgents } from "@/hooks/use-aggregated-agents";
import { buildBoardModel, keepSameJobs, type BoardModel } from "@/board/board-model";
import { useMovingJobs, useSharing } from "@/sharing/use-sharing";
import { usePlannedJobsStore } from "@/board/planned-jobs-store";

const CLOCK_TICK_MS = 30_000;

/** The minute-resolution clock the cards' elapsed times are read against. */
export function useBoardClock(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), CLOCK_TICK_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
}

export function useBoard(
  input: { projectName?: string | null; query?: string; pcId?: string | null } = {},
): BoardModel & {
  agents: ReturnType<typeof useAggregatedAgents>["agents"];
  isInitialLoad: boolean;
} {
  const { agents, isInitialLoad } = useAggregatedAgents();
  const plannedJobs = usePlannedJobsStore((state) => state.jobs);
  const sharing = useSharing();
  const movingJobs = useMovingJobs();
  const now = useBoardClock();
  const built = useMemo(
    () =>
      buildBoardModel({
        agents,
        plannedJobs,
        projectName: input.projectName,
        query: input.query,
        sharing,
        movingJobs,
        pcId: input.pcId,
        now,
      }),
    [agents, plannedJobs, input.projectName, input.query, input.pcId, sharing, movingJobs, now],
  );
  const [shown, setShown] = useState(() => ({ built, model: built }));
  let { model } = shown;
  if (shown.built !== built) {
    model = keepSameJobs(shown.model, built);
    setShown({ built, model });
  }
  return { ...model, agents, isInitialLoad };
}
