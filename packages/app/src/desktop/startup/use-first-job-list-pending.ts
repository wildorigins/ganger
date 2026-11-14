import { useMemo, useSyncExternalStore } from "react";
import { getHostRuntimeStore, useHosts } from "@/runtime/host-runtime";
import { isFirstJobListPending } from "./startup-state";

export function useFirstJobListPending(): boolean {
  const hosts = useHosts();
  const runtime = getHostRuntimeStore();
  const runtimeVersion = useSyncExternalStore(
    (onStoreChange) => runtime.subscribeAll(onStoreChange),
    () => runtime.getVersion(),
    () => runtime.getVersion(),
  );
  return useMemo(() => {
    // runtimeVersion is referenced so the answer is recomputed when any host changes.
    void runtimeVersion;
    return isFirstJobListPending(hosts.map((host) => runtime.getSnapshot(host.serverId)));
  }, [hosts, runtime, runtimeVersion]);
}
