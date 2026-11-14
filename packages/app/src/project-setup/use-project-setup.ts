import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { useFetchQuery } from "@/data/query";
import type { DaemonClient } from "@ganger/client/internal/daemon-client";
import type { GangerConfigRaw } from "@ganger/protocol/ganger-config-schema";
import { useHostRuntimeClient } from "@/runtime/host-runtime";
import type { ProjectChoice } from "@/pages/project-options";

type ReadProjectConfigData = Awaited<ReturnType<DaemonClient["readProjectConfig"]>>;

export const AGENTS_FILE = "AGENTS.md";

/** The same key Settings uses for a project's ganger.json, so both see one copy. */
function configKey(project: ProjectChoice | null) {
  return ["project-config", project?.serverId ?? "", project?.repoRoot ?? ""] as const;
}

const decoder = new TextDecoder();

async function readText(
  client: DaemonClient,
  cwd: string,
  path: string,
): Promise<{ text: string; modifiedAt: string } | null> {
  try {
    const file = await client.readFile(cwd, path);
    return { text: decoder.decode(file.bytes), modifiedAt: file.modifiedAt };
  } catch {
    return null;
  }
}

export interface ProjectSetupControls {
  config: GangerConfigRaw | null;
  loadError: string | null;
  packageScripts: string | null;
  agents: { text: string; modifiedAt: string } | null;
  agentsLoaded: boolean;
  saving: boolean;
  saveError: string | null;
  /** Applies a change to ganger.json as it is on disk now, so two edits never undo each other. */
  update: (change: (config: GangerConfigRaw) => GangerConfigRaw) => Promise<void>;
  saveAgents: (text: string) => Promise<void>;
}

export function useProjectSetup(project: ProjectChoice | null): ProjectSetupControls {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const client = useHostRuntimeClient(project?.serverId ?? "");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const enabled = Boolean(client && project);

  const configQuery = useFetchQuery({
    queryKey: configKey(project),
    queryFn: () => client!.readProjectConfig(project!.repoRoot),
    enabled,
    retry: false,
    dataShape: "value",
    staleTimeMs: 10_000,
  });
  const packageQuery = useFetchQuery({
    queryKey: ["project-file", project?.serverId, project?.repoRoot, "package.json"],
    queryFn: async () => (await readText(client!, project!.repoRoot, "package.json"))?.text ?? null,
    enabled,
    dataShape: "value",
    staleTimeMs: 10_000,
  });
  const agentsQuery = useFetchQuery({
    queryKey: ["project-file", project?.serverId, project?.repoRoot, AGENTS_FILE],
    queryFn: () => readText(client!, project!.repoRoot, AGENTS_FILE),
    enabled,
    dataShape: "value",
    staleTimeMs: 10_000,
  });

  const data = configQuery.data;
  const config = data?.ok ? (data.config ?? {}) : null;

  const write = useCallback(
    async (
      change: (config: GangerConfigRaw) => GangerConfigRaw,
      current: ReadProjectConfigData,
    ) => {
      if (!client || !project || !current.ok) throw new Error(t("project.saveFailed"));
      return client.writeProjectConfig({
        repoRoot: project.repoRoot,
        config: change(current.config ?? {}),
        expectedRevision: current.revision,
      });
    },
    [client, project, t],
  );

  const update = useCallback(
    async (change: (config: GangerConfigRaw) => GangerConfigRaw) => {
      if (!client || !project || !data) return;
      setSaving(true);
      setSaveError(null);
      try {
        let result = await write(change, data);
        if (!result.ok && result.error.code === "stale_project_config") {
          // Someone saved ganger.json since it was read: apply the change to theirs instead.
          const fresh = await client.readProjectConfig(project.repoRoot);
          result = await write(change, fresh);
        }
        if (!result.ok) throw new Error(t("project.saveFailed"));
        queryClient.setQueryData<ReadProjectConfigData>(configKey(project), {
          ok: true,
          config: result.config,
          revision: result.revision,
          requestId: "local-cache",
          repoRoot: project.repoRoot,
        });
      } catch (error) {
        setSaveError(error instanceof Error ? error.message : String(error));
      } finally {
        setSaving(false);
      }
    },
    [client, data, project, queryClient, t, write],
  );

  const saveAgents = useCallback(
    async (text: string) => {
      if (!client || !project) return;
      setSaving(true);
      setSaveError(null);
      try {
        let current = agentsQuery.data ?? null;
        if (!current) {
          await client.createFileEntry({
            cwd: project.repoRoot,
            parentPath: "",
            name: AGENTS_FILE,
            kind: "file",
          });
          current = await readText(client, project.repoRoot, AGENTS_FILE);
        }
        const result = await client.writeFile({
          cwd: project.repoRoot,
          path: AGENTS_FILE,
          content: text,
          expectedModifiedAt: current?.modifiedAt ?? "",
        });
        if (result.status === "error") throw new Error(result.error);
        if (result.status === "conflict") throw new Error(t("project.agentsChanged"));
        await agentsQuery.refetch();
      } catch (error) {
        setSaveError(error instanceof Error ? error.message : String(error));
      } finally {
        setSaving(false);
      }
    },
    [agentsQuery, client, project, t],
  );

  let loadError: string | null = null;
  if (configQuery.error) loadError = configQuery.error.message;
  else if (data && !data.ok) loadError = t("project.configUnreadable");

  return {
    config,
    loadError,
    packageScripts: packageQuery.data ?? null,
    agents: agentsQuery.data ?? null,
    agentsLoaded: agentsQuery.isFetched,
    saving,
    saveError,
    update,
    saveAgents,
  };
}
