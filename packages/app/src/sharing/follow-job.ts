import { useEffect } from "react";
import { useBoard } from "@/board/use-board";
import { agentTab, closeTabs, openTab } from "@/shell/tabs/model";
import { showTab } from "@/shell/tabs/routes";
import { useShellTabsStore } from "@/shell/tabs/store";

/** A job on screen that has moved is shown where it is now, in place of the one left behind. */
export function useFollowMovedJob(serverId: string, agentId: string, shown: boolean): void {
  const { columns } = useBoard();
  const job = Object.values(columns)
    .flat()
    .find((entry) => entry.agentId === agentId);
  const nowOn = job?.place?.pc.online && !job.place.move ? job.serverId : serverId;
  useEffect(() => {
    if (nowOn === serverId || !shown) return;
    const next = agentTab(nowOn, agentId);
    useShellTabsStore
      .getState()
      .update((layout) => closeTabs(openTab(layout, next), [agentTab(serverId, agentId).id]));
    showTab(next.id);
  }, [agentId, nowOn, serverId, shown]);
}
