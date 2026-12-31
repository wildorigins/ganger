import type { GangerConfigRaw } from "./ganger-config-schema.js";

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

/** The service Project setup writes when the project has none of its own yet. */
export const DEFAULT_PREVIEW_SCRIPT = "app";

/** The service Preview starts: the one Project setup named, else the first service there is. */
export function previewScriptName(config: GangerConfigRaw | null): string {
  const named = config?.jobs?.previewScript;
  if (named) return named;
  const service = Object.entries(config?.scripts ?? {}).find(
    ([, entry]) => entry.type === "service",
  );
  return service?.[0] ?? DEFAULT_PREVIEW_SCRIPT;
}
