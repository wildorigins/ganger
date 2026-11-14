import { useMemo } from "react";
import type { SelectFieldOption } from "@/components/ui/select-field";
import { useProjects } from "@/hooks/use-projects";
import { useProvidersSnapshot } from "@/hooks/use-providers-snapshot";
import { agentName } from "@/jobs/jobs-model";

export interface ProjectChoice {
  key: string;
  name: string;
  serverId: string;
  projectId: string;
  repoRoot: string;
}

/** Each project once, on the first host that has it online, as the planner picks them. */
export function useProjectChoices(serverId?: string | null): ProjectChoice[] {
  const { projects } = useProjects();
  return useMemo(
    () =>
      projects.flatMap((project) => {
        const hosts = serverId
          ? project.hosts.filter((entry) => entry.serverId === serverId)
          : project.hosts;
        const host = hosts.find((entry) => entry.isOnline) ?? hosts[0];
        if (!host) return [];
        return [
          {
            key: project.viewKey,
            name: project.projectCustomName || project.projectName,
            serverId: host.serverId,
            projectId: host.projectId,
            repoRoot: host.repoRoot,
          },
        ];
      }),
    [projects, serverId],
  );
}

/** The agents set up on a host, by the names Wild OS gives them. */
export function useAgentOptions(serverId: string | null): SelectFieldOption<string>[] {
  const { entries } = useProvidersSnapshot(serverId);
  return useMemo(
    () =>
      (entries ?? [])
        .filter((entry) => entry.enabled !== false && entry.status !== "unavailable")
        .map((entry) => ({
          id: entry.provider,
          value: entry.provider,
          label: agentName(entry.provider, entry.label ?? entry.provider),
        })),
    [entries],
  );
}

/** The models an agent offers, for a template that wants one in particular. */
export function useModelOptions(
  serverId: string | null,
  provider: string | null,
): SelectFieldOption<string>[] {
  const { entries } = useProvidersSnapshot(serverId);
  return useMemo(() => {
    const entry = entries?.find((candidate) => candidate.provider === provider);
    return (entry?.models ?? [])
      .filter((model) => model.isSelectable !== false)
      .map((model) => ({ id: model.id, value: model.id, label: model.label ?? model.id }));
  }, [entries, provider]);
}
