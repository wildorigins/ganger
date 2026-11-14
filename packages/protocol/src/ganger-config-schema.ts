import { z } from "zod";

const TCP_PORT_RANGE_PATTERN = /^(\d{1,5})-(\d{1,5})$/;

export const GangerServicePortAllocationSchema = z
  .object({
    range: z.string().trim().regex(TCP_PORT_RANGE_PATTERN).optional(),
    portScript: z.string().trim().min(1).optional(),
  })
  .strict()
  .refine(
    (value) => value.range !== undefined || value.portScript !== undefined,
    "Expected range or portScript",
  )
  .refine((value) => {
    if (!value.range) return true;
    const match = TCP_PORT_RANGE_PATTERN.exec(value.range);
    if (!match) return false;
    const start = Number(match[1]);
    const end = Number(match[2]);
    return start >= 1 && end <= 65_535 && start <= end;
  }, "Expected an inclusive TCP port range from 1-65535");

export function normalizeLifecycleCommands(commands: unknown): string[] {
  if (typeof commands === "string") {
    return commands.trim().length > 0 ? [commands] : [];
  }
  if (!Array.isArray(commands)) {
    return [];
  }
  return commands.filter((command): command is string => {
    return typeof command === "string" && command.trim().length > 0;
  });
}

export const GangerLifecycleCommandRawSchema = z.union([z.string(), z.array(z.string())]);

export const GangerScriptEntryRawSchema = z
  .object({
    type: z.unknown().optional(),
    command: z.unknown().optional(),
    port: z.unknown().optional(),
  })
  .passthrough();

export const GangerWorktreeConfigRawSchema = z
  .object({
    setup: GangerLifecycleCommandRawSchema.optional(),
    teardown: GangerLifecycleCommandRawSchema.optional(),
    terminals: z.unknown().optional(),
    servicePorts: GangerServicePortAllocationSchema.optional(),
  })
  .passthrough();

export const GangerMetadataGenerationEntrySchema = z
  .object({
    instructions: z.string().optional(),
  })
  .passthrough()
  .catch({});

export const GangerMetadataGenerationSchema = z
  .object({
    title: GangerMetadataGenerationEntrySchema.optional(),
    branchName: GangerMetadataGenerationEntrySchema.optional(),
    commitMessage: GangerMetadataGenerationEntrySchema.optional(),
    pullRequest: GangerMetadataGenerationEntrySchema.optional(),
  })
  // COMPAT(projectMetadataAgentTitle): `agentTitle` project metadata prompts were removed
  // in v0.1.96; keep legacy ganger.json parseable until 2026-12-16.
  .passthrough()
  .catch({});

export const GangerJobCheckSchema = z
  .object({
    name: z.string(),
    command: z.string(),
    enabled: z.boolean().optional(),
  })
  .passthrough();

/** How jobs in this project start, preview and reach Review. Project setup edits it. */
export const GangerJobsConfigRawSchema = z
  .object({
    /** The service under `scripts` that Preview starts on a free port. */
    previewScript: z.string().optional(),
    /** Switch to Preview by itself once the app is running. */
    openPreview: z.boolean().optional(),
    /** Run in the job's folder when its agent finishes; a job reaches Review only if they pass. */
    checks: z.array(GangerJobCheckSchema).optional(),
    /** New job worktrees branch from this instead of the default branch. */
    baseBranch: z.string().optional(),
    /** Offer the project's open GitHub issues when starting a job. */
    showIssues: z.boolean().optional(),
  })
  .passthrough();

export const GangerConfigRawSchema = z
  .object({
    worktree: GangerWorktreeConfigRawSchema.optional(),
    scripts: z.record(z.string(), GangerScriptEntryRawSchema).optional(),
    metadataGeneration: GangerMetadataGenerationSchema.optional(),
    jobs: GangerJobsConfigRawSchema.optional(),
  })
  .passthrough();

export const WorktreeConfigSchema = GangerWorktreeConfigRawSchema.extend({
  setup: z.unknown().optional().transform(normalizeLifecycleCommands),
  teardown: z.unknown().optional().transform(normalizeLifecycleCommands),
})
  .passthrough()
  .catch({ setup: [], teardown: [] });

export const ScriptEntrySchema = GangerScriptEntryRawSchema.catch({});

export const GangerConfigSchema = GangerConfigRawSchema.extend({
  worktree: WorktreeConfigSchema.optional(),
  scripts: z.record(z.string(), ScriptEntrySchema).optional().catch({}),
  metadataGeneration: GangerMetadataGenerationSchema.optional(),
  jobs: GangerJobsConfigRawSchema.optional().catch(undefined),
})
  .passthrough()
  .catch({});

export const GangerConfigRevisionSchema = z.object({
  mtimeMs: z.number(),
  size: z.number(),
});

export const ProjectConfigRpcErrorSchema = z.discriminatedUnion("code", [
  z.object({ code: z.literal("project_not_found") }),
  z.object({ code: z.literal("invalid_project_config") }),
  z.object({
    code: z.literal("stale_project_config"),
    currentRevision: GangerConfigRevisionSchema.nullable(),
  }),
  z.object({ code: z.literal("write_failed") }),
]);

export type GangerScriptEntryRaw = z.infer<typeof GangerScriptEntryRawSchema>;
export type GangerMetadataGenerationEntry = z.infer<typeof GangerMetadataGenerationEntrySchema>;
export type GangerMetadataGeneration = z.infer<typeof GangerMetadataGenerationSchema>;
export type GangerServicePortAllocation = z.infer<typeof GangerServicePortAllocationSchema>;
export type GangerJobCheck = z.infer<typeof GangerJobCheckSchema>;
export type GangerJobsConfig = z.infer<typeof GangerJobsConfigRawSchema>;
export type GangerConfigRaw = z.infer<typeof GangerConfigRawSchema>;
export type GangerConfig = z.infer<typeof GangerConfigSchema>;
export type GangerConfigRevision = z.infer<typeof GangerConfigRevisionSchema>;
export type ProjectConfigRpcError = z.infer<typeof ProjectConfigRpcErrorSchema>;
