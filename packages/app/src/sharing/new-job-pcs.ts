import { useMemo, useState } from "react";
import type { ShareState } from "@ganger/protocol/share";
import { useBoard } from "@/board/use-board";
import { useProjects } from "@/hooks/use-projects";
import type { ProjectChoice } from "@/pages/project-options";
import { linkedPcs } from "./sharing-model";
import { useSharing } from "./use-sharing";

/** The PC the user wants new jobs on. A PC that is off, or was unlinked, means this one. */
export function newJobPc(sharing: ShareState, workingByHost: ReadonlyMap<string, number>): string {
  const here = sharing.self.serverId;
  const online = linkedPcs(sharing).flatMap((pc) => (pc.online && pc.serverId ? pc.serverId : []));
  const { newJobsOn } = sharing.settings;
  if (newJobsOn === "quieter") {
    const working = (serverId: string) => workingByHost.get(serverId) ?? 0;
    return online.reduce((best, pc) => (working(pc) < working(best) ? pc : best), here);
  }
  return online.includes(newJobsOn) ? newJobsOn : here;
}

export interface NewJobProject extends ProjectChoice {
  /** Set when a job in it would run on another PC than this one. */
  pcName: string | null;
}

/**
 * The projects a new job can be for. One that several linked PCs have is there once, on the PC
 * the user wants new jobs on, or else on this one.
 */
export function useNewJobProjects(): NewJobProject[] {
  const { projects } = useProjects();
  const sharing = useSharing();
  const { workingByHost } = useBoard();
  // Decided once: a plan must not change PC because a job elsewhere finished meanwhile.
  const [wanted, setWanted] = useState<string | null>(null);
  if (sharing && !wanted) setWanted(newJobPc(sharing, workingByHost));
  return useMemo(() => {
    const here = sharing?.self.serverId;
    const rankOf = (host: { serverId: string; isOnline: boolean }) => {
      if (!host.isOnline) return 3;
      if (host.serverId === wanted) return 0;
      return host.serverId === here ? 1 : 2;
    };
    const best = new Map<string, { rank: number; project: NewJobProject }>();
    for (const project of projects) {
      const name = project.projectCustomName || project.projectName;
      // Without linked PCs, two projects of the same name are two projects.
      const key = sharing ? name : project.viewKey;
      for (const host of project.hosts) {
        const rank = rankOf(host);
        if (rank >= (best.get(key)?.rank ?? Infinity)) continue;
        const { serverId, projectId, repoRoot } = host;
        const pcName = sharing?.peers.find((peer) => peer.serverId === serverId)?.name ?? null;
        best.set(key, {
          rank,
          project: { key: project.viewKey, name, serverId, projectId, repoRoot, pcName },
        });
      }
    }
    return [...best.values()].map((entry) => entry.project);
  }, [projects, sharing, wanted]);
}
