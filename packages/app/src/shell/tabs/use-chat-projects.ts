import { useCallback, useMemo } from "react";
import { useProjects } from "@/hooks/use-projects";
import { useSessionStore } from "@/stores/session-store";

export interface ChatProject {
  projectId: string;
  name: string;
  folder: string;
}

/** The projects of one host that a chat can start in. */
export function useChatProjects(serverId: string): ChatProject[] {
  const { projects } = useProjects();
  return useMemo(
    () =>
      projects.flatMap((project) =>
        project.hosts
          .filter((host) => host.serverId === serverId)
          .map((host) => ({
            projectId: host.projectId,
            name: host.projectCustomName || host.projectName,
            folder: host.repoRoot,
          })),
      ),
    [projects, serverId],
  );
}

/**
 * The workspace of a project's own folder, made when the project has none. Chats start there
 * rather than in a worktree, which is what a job gets.
 */
export function useProjectFolderWorkspace(
  serverId: string,
): (project: ChatProject) => Promise<string> {
  return useCallback(
    async (project) => {
      const session = useSessionStore.getState().sessions[serverId];
      for (const workspace of session?.workspaces.values() ?? []) {
        if (
          workspace.projectId === project.projectId &&
          workspace.workspaceDirectory === project.folder &&
          !workspace.background &&
          !workspace.archivingAt
        ) {
          return workspace.id;
        }
      }
      if (!session?.client) throw new Error("The host is not connected");
      const { workspace, error } = await session.client.createWorkspace({
        source: { kind: "directory", path: project.folder, projectId: project.projectId },
      });
      if (!workspace) throw new Error(error ?? "The project folder did not open");
      return workspace.id;
    },
    [serverId],
  );
}
