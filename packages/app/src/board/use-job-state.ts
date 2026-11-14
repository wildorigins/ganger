import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import type { JobState } from "@ganger/protocol/jobs";
import { useFetchQuery } from "@/data/query";
import { useHostFeature } from "@/runtime/host-features";
import { useHostRuntimeClient, useHostRuntimeIsConnected } from "@/runtime/host-runtime";

const REFRESH_MS = 5_000;

export function jobStateQueryKey(serverId: string, agentId: string) {
  return ["job-state", serverId, agentId] as const;
}

/** What a job has used, its checkpoints and its levels, kept fresh while the job view is open. */
export function useJobState(serverId: string, agentId: string) {
  const client = useHostRuntimeClient(serverId);
  const isConnected = useHostRuntimeIsConnected(serverId);
  const supported = useHostFeature(serverId, "jobs");
  const queryClient = useQueryClient();
  const query = useFetchQuery({
    queryKey: jobStateQueryKey(serverId, agentId),
    queryFn: async (): Promise<JobState | null> => {
      if (!client) return null;
      return client.getJobState(agentId);
    },
    enabled: supported && Boolean(client && isConnected),
    dataShape: "value",
    staleTimeMs: REFRESH_MS,
    refetchInterval: REFRESH_MS,
  });
  const replace = useCallback(
    (state: JobState | null) => {
      if (state) queryClient.setQueryData(jobStateQueryKey(serverId, agentId), state);
    },
    [agentId, queryClient, serverId],
  );
  return { state: query.data ?? null, supported, replace, refetch: query.refetch };
}
