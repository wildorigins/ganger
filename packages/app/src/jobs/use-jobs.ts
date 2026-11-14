import { useMemo } from "react";
import type { JobHistoryEntry, JobOutcomeFilter } from "@ganger/protocol/messages";
import { useFetchQueries } from "@/data/query";
import { useHostFeatureMap } from "@/runtime/host-features";
import {
  getHostRuntimeStore,
  useHostRuntimeConnectionStatuses,
  useHosts,
} from "@/runtime/host-runtime";
import { mergeHostJobs } from "@/jobs/jobs-model";

const REFRESH_MS = 15_000;
const JOB_LIMIT = 500;

export type HostJob = JobHistoryEntry & { serverId: string };

export interface UseJobsResult {
  jobs: HostJob[];
  isLoading: boolean;
  error: string | null;
}

/** Every job on every connected host, searched and filtered by the daemons. */
export function useJobs(input: { query: string; outcome: JobOutcomeFilter }): UseJobsResult {
  const hosts = useHosts();
  const serverIds = useMemo(() => hosts.map((host) => host.serverId), [hosts]);
  const supported = useHostFeatureMap(serverIds, "jobHistory");
  const statuses = useHostRuntimeConnectionStatuses(serverIds);
  const ready = serverIds.filter(
    (serverId) => supported.get(serverId) && statuses.get(serverId) === "online",
  );
  const query = input.query.trim();

  const results = useFetchQueries<JobHistoryEntry[]>(
    ready.map((serverId) => ({
      queryKey: ["jobs", serverId, query, input.outcome],
      queryFn: async () => {
        const client = getHostRuntimeStore().getClient(serverId);
        if (!client) return [];
        return client.listJobs({
          ...(query ? { query } : {}),
          outcome: input.outcome,
          limit: JOB_LIMIT,
        });
      },
      dataShape: "list",
      staleTimeMs: REFRESH_MS,
      refetchInterval: REFRESH_MS,
    })),
  );

  const jobs = mergeHostJobs(
    ready.map((serverId, index) => ({ serverId, jobs: results[index]?.data ?? [] })),
  );
  const firstError = results.find((result) => result.error)?.error ?? null;
  return {
    jobs,
    isLoading: results.some((result) => result.isLoading),
    error: firstError ? firstError.message : null,
  };
}
