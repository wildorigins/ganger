import { useMemo } from "react";
import { useFetchQueries, useFetchQuery } from "@/data/query";
import type { ProjectChoice } from "@/pages/project-options";
import { githubRepo } from "@/project-setup/project-config-edit";
import { getHostRuntimeStore, useHostRuntimeClient } from "@/runtime/host-runtime";
import {
  readAuthState,
  readOpenIssues,
  type IssuesAuthState,
  type OpenIssue,
} from "@/issues/issues-model";

/** gh lists at most this many; the daemon's search allows no more. */
const ISSUE_LIMIT = 50;

export interface GitHubProject extends ProjectChoice {
  repo: string;
}

function remoteQuery(project: ProjectChoice) {
  return {
    queryKey: ["project-remote", project.serverId, project.repoRoot],
    queryFn: async () => {
      const client = getHostRuntimeStore().getClient(project.serverId);
      if (!client) return null;
      return (await client.getCheckoutStatus(project.repoRoot)).remoteUrl ?? null;
    },
    dataShape: "value" as const,
    staleTimeMs: 60_000,
  };
}

/** Projects whose remote is on GitHub, as "owner/repo", read from each project's own checkout. */
export function useGitHubProjects(projects: readonly ProjectChoice[]): GitHubProject[] {
  const remotes = useFetchQueries<string | null>(projects.map(remoteQuery));
  const repos = remotes.map((result) => githubRepo(result.data));
  const key = repos.join("|");
  return useMemo(
    () =>
      projects.flatMap((project, index) => {
        const repo = key.split("|")[index];
        return repo ? [{ ...project, repo }] : [];
      }),
    [key, projects],
  );
}

/** "owner/repo" for one project, or null when its remote is not on GitHub. */
export function useGitHubRepo(project: ProjectChoice | null): string | null {
  const projects = useMemo(() => (project ? [project] : []), [project]);
  return useGitHubProjects(projects)[0]?.repo ?? null;
}

export interface OpenIssuesResult {
  issues: OpenIssue[];
  authState: IssuesAuthState;
  error: string | null;
  loading: boolean;
}

/**
 * The project's open issues, read by the daemon through the user's own gh CLI. It is the user's
 * traffic to GitHub, with the user's sign-in; Ganger sends nothing of its own.
 */
export function useOpenIssues(project: GitHubProject | null): OpenIssuesResult {
  const client = useHostRuntimeClient(project?.serverId ?? "");
  const query = useFetchQuery({
    queryKey: ["github-open-issues", project?.serverId ?? "", project?.repoRoot ?? ""],
    queryFn: () =>
      client!.searchForge({
        cwd: project!.repoRoot,
        query: "",
        limit: ISSUE_LIMIT,
        kinds: ["issue"],
      }),
    enabled: Boolean(client && project),
    dataShape: "value",
    staleTimeMs: 30_000,
    retry: false,
  });
  const data = query.data;
  return {
    issues: data ? readOpenIssues(data.items) : [],
    authState: data ? readAuthState(data.authState) : "authenticated",
    error: data?.error ?? (query.error ? query.error.message : null),
    loading: query.isLoading,
  };
}
