import { useEffect, useRef } from "react";
import { useFetchQuery } from "@/data/query";
import { useProjectChoices } from "@/pages/project-options";
import { previewScriptName, readJobs } from "@/project-setup/project-config-edit";
import { getHostRuntimeStore, useHostRuntimeClient } from "@/runtime/host-runtime";
import { useWorkspace } from "@/stores/session-store-hooks";

/** What the job view knows about a workspace's scripts. */
export interface JobPreviewScript {
  scriptName: string;
  type?: "script" | "service";
  port: number | null;
  lifecycle: "running" | "stopped";
}

/** The service to preview: the one Project setup names, else the first service, if any. */
export function pickPreviewScript(
  scripts: readonly JobPreviewScript[] | undefined,
  named: string | null,
): JobPreviewScript | null {
  const services = (scripts ?? []).filter((script) => script.type !== "script");
  return services.find((script) => script.scriptName === named) ?? services[0] ?? null;
}

/** Where the app listens once it runs; null until then. */
export function previewUrl(script: JobPreviewScript | null): string | null {
  return script?.lifecycle === "running" && script.port ? `http://localhost:${script.port}` : null;
}

/**
 * The address the job view's Preview shows. When Preview is wanted, or the project says to open it
 * by itself, the project's run command starts on a free port, and the address appears once the
 * app is up.
 */
export function useJobPreviewUrl(input: {
  serverId: string;
  workspaceId: string | null;
  scripts: readonly JobPreviewScript[] | undefined;
  wanted: boolean;
}): string | null {
  const workspace = useWorkspace(input.serverId, input.workspaceId);
  const project = useProjectChoices(input.serverId).find(
    (entry) => entry.projectId === workspace?.projectId,
  );
  const client = useHostRuntimeClient(input.serverId);
  const config = useFetchQuery({
    queryKey: ["project-config", input.serverId, project?.repoRoot ?? ""],
    queryFn: () => client!.readProjectConfig(project!.repoRoot),
    enabled: Boolean(client && project),
    retry: false,
    dataShape: "value",
    staleTimeMs: 10_000,
  });
  const projectConfig = config.data?.ok ? (config.data.config ?? {}) : null;
  const openByItself = readJobs(projectConfig).openPreview === true;
  const script = pickPreviewScript(input.scripts, previewScriptName(projectConfig));
  const wanted = input.wanted || openByItself;

  const started = useRef<string | null>(null);
  useEffect(() => {
    const workspaceId = input.workspaceId;
    if (!wanted || !workspaceId || !script || script.lifecycle === "running") return;
    const key = `${workspaceId}:${script.scriptName}`;
    if (started.current === key) return;
    started.current = key;
    const daemon = getHostRuntimeStore().getClient(input.serverId);
    void daemon
      ?.startWorkspaceScript(workspaceId, script.scriptName)
      .catch((error) => console.warn("[Job] Preview did not start", error));
  }, [input.serverId, input.workspaceId, script, wanted]);

  return previewUrl(script);
}
