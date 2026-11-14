import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import type { JobTemplate, JobTemplateInput } from "@ganger/protocol/messages";
import { useFetchQuery } from "@/data/query";
import { useHostFeature } from "@/runtime/host-features";
import { useHostRuntimeClient, useHostRuntimeIsConnected } from "@/runtime/host-runtime";
import { schedulesQueryBaseKey } from "@/schedules/aggregated-schedules";
import { sortTemplates } from "@/templates/templates-model";

export function templatesQueryKey(serverId: string) {
  return ["job-templates", serverId] as const;
}

export interface TemplatesControls {
  supported: boolean;
  templates: JobTemplate[] | null;
  loadError: string | null;
  save: (template: JobTemplateInput) => Promise<void>;
  remove: (id: string) => Promise<void>;
}

/** The host's templates. Saving one with a schedule changes Schedules too, so both refresh. */
export function useTemplates(serverId: string | null): TemplatesControls {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const client = useHostRuntimeClient(serverId ?? "");
  const isConnected = useHostRuntimeIsConnected(serverId ?? "");
  const supported = useHostFeature(serverId, "jobTemplates");

  const query = useFetchQuery({
    queryKey: templatesQueryKey(serverId ?? ""),
    queryFn: async () => sortTemplates((await client?.listTemplates()) ?? []),
    enabled: supported && Boolean(serverId && client && isConnected),
    dataShape: "list",
    staleTimeMs: 30_000,
  });

  const apply = useCallback(
    (templates: JobTemplate[]) => {
      if (!serverId) return;
      queryClient.setQueryData(templatesQueryKey(serverId), sortTemplates(templates));
      void queryClient.invalidateQueries({ queryKey: schedulesQueryBaseKey });
    },
    [queryClient, serverId],
  );

  const save = useCallback(
    async (template: JobTemplateInput) => {
      if (!client) throw new Error(t("workspace.terminal.hostDisconnected"));
      apply(await client.saveTemplate(template));
    },
    [apply, client, t],
  );

  const remove = useCallback(
    async (id: string) => {
      if (!client) throw new Error(t("workspace.terminal.hostDisconnected"));
      apply(await client.deleteTemplate(id));
    },
    [apply, client, t],
  );

  return {
    supported,
    templates: query.data ?? null,
    loadError: query.error ? query.error.message : null,
    save,
    remove,
  };
}
