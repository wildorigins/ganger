import { useSyncExternalStore } from "react";
import { getHostRuntimeStore, useHosts } from "@/runtime/host-runtime";
import { isFirstJobListPending } from "./startup-state";

export function useFirstJobListPending(): boolean {
  const hosts = useHosts();
  const runtime = getHostRuntimeStore();
  // The answer itself is the snapshot. Read in a memo keyed on the runtime's version, the React
  // Compiler drops the version as unused and the first answer sticks, which kept the window hidden.
  const getPending = () =>
    isFirstJobListPending(hosts.map((host) => runtime.getSnapshot(host.serverId)));
  return useSyncExternalStore(
    (onStoreChange) => runtime.subscribeAll(onStoreChange),
    getPending,
    getPending,
  );
}
