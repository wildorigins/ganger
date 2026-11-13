import { useEffect, useMemo, useState } from "react";
import { useAggregatedAgents } from "@/hooks/use-aggregated-agents";
import { buildBoardModel, type BoardModel } from "@/board/board-model";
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
  input: { projectName?: string | null; query?: string } = {},
): BoardModel & {
  agents: ReturnType<typeof useAggregatedAgents>["agents"];
  isInitialLoad: boolean;
} {
  const { agents, isInitialLoad } = useAggregatedAgents();
  const plannedJobs = usePlannedJobsStore((state) => state.jobs);
  const now = useBoardClock();
  const model = useMemo(
    () =>
      buildBoardModel({
        agents,
        plannedJobs,
        projectName: input.projectName,
        query: input.query,
        now,
      }),
    [agents, plannedJobs, input.projectName, input.query, now],
  );
  return { ...model, agents, isInitialLoad };
}
