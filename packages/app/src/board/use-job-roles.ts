import type { JobRoles } from "@ganger/protocol/messages";
import { jobRolesQueryKey } from "@/connections/quick-tasks-panel";
import { useFetchQuery } from "@/data/query";
import { useHostFeature } from "@/runtime/host-features";
import { useHostRuntimeClient, useHostRuntimeIsConnected } from "@/runtime/host-runtime";

const EMPTY_ROLES: JobRoles = {};

/** Who plans, works and reviews on a host, as set under Connections. */
export function useJobRoles(serverId: string | null): JobRoles {
  const client = useHostRuntimeClient(serverId ?? "");
  const isConnected = useHostRuntimeIsConnected(serverId ?? "");
  const supported = useHostFeature(serverId ?? "", "jobRoles");
  const query = useFetchQuery({
    queryKey: jobRolesQueryKey(serverId ?? ""),
    queryFn: async () => {
      if (!client) return EMPTY_ROLES;
      return client.getJobRoles();
    },
    enabled: Boolean(serverId) && supported && Boolean(client && isConnected),
    dataShape: "value",
    staleTimeMs: 30_000,
  });
  return query.data ?? EMPTY_ROLES;
}
