import { z } from "zod";

/**
 * How a job ended, or where it stands while it is still on the Board. Merged and not kept are
 * read from git when the job is archived, so they hold however the work was merged.
 */
export const JobOutcomeSchema = z.enum([
  "working",
  "needs_you",
  "review",
  "merged",
  "merged_after_changes",
  "not_kept",
  "thrown_away",
  "stopped",
  "stopped_at_limit",
  "finished",
]);

export const JobOutcomeFilterSchema = z.enum(["all", "merged", "not_kept", "stopped"]);

export const JobHistoryEntrySchema = z.object({
  agentId: z.string(),
  title: z.string().nullable(),
  provider: z.string(),
  model: z.string().nullable(),
  projectName: z.string().nullable(),
  cwd: z.string(),
  createdAt: z.string(),
  /** When it was archived, or its last activity while it is still open. */
  finishedAt: z.string(),
  archived: z.boolean(),
  outcome: JobOutcomeSchema,
  changes: z.object({ added: z.number(), removed: z.number() }).nullable(),
  tokens: z.number().nullable(),
  /** Where the search found it, when there is a search. */
  matchedIn: z.array(z.enum(["title", "chat", "changes"])),
  /** A short piece of the chat or a changed file around the match. */
  snippet: z.string().nullable(),
  /** Which of two attempts at one job this is, while it is still one of a pair. */
  attempt: z.enum(["A", "B"]).nullable().optional(),
});

export const JobsListRequestSchema = z.object({
  type: z.literal("jobs.list.request"),
  requestId: z.string(),
  query: z.string().optional(),
  outcome: JobOutcomeFilterSchema.optional(),
  limit: z.number().int().positive().optional(),
});

export const JobsListResponseSchema = z.object({
  type: z.literal("jobs.list.response"),
  payload: z
    .object({
      requestId: z.string(),
      jobs: z.array(JobHistoryEntrySchema),
      error: z.string().nullable(),
    })
    .passthrough(),
});

/** A weekly or daily time, kept simple enough to read back as "Mondays 09:00". */
export const TemplateScheduleSchema = z.object({
  /** 0 is Sunday. Every day is all seven, weekdays are one to five. */
  days: z.array(z.number().int().min(0).max(6)),
  /** 24 hour time, such as 09:00. */
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
});

export const JobTemplateSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  prompt: z.string(),
  provider: z.string(),
  model: z.string().nullable(),
  /** The project a scheduled run starts in, and the default for Use. */
  projectRoot: z.string().nullable(),
  schedule: TemplateScheduleSchema.nullable(),
  /** The entry under Schedules that runs it, while it has a schedule. */
  scheduleId: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const JobTemplateInputSchema = z.object({
  /** Missing for a new template. */
  id: z.string().optional(),
  name: z.string(),
  description: z.string(),
  prompt: z.string(),
  provider: z.string(),
  model: z.string().nullable(),
  projectRoot: z.string().nullable(),
  schedule: TemplateScheduleSchema.nullable(),
});

export const TemplatesListRequestSchema = z.object({
  type: z.literal("templates.list.request"),
  requestId: z.string(),
});

export const TemplatesSaveRequestSchema = z.object({
  type: z.literal("templates.save.request"),
  requestId: z.string(),
  template: JobTemplateInputSchema,
});

export const TemplatesDeleteRequestSchema = z.object({
  type: z.literal("templates.delete.request"),
  requestId: z.string(),
  id: z.string(),
});

const TemplatesPayloadSchema = z
  .object({
    requestId: z.string(),
    templates: z.array(JobTemplateSchema),
    error: z.string().nullable(),
  })
  .passthrough();

export const TemplatesListResponseSchema = z.object({
  type: z.literal("templates.list.response"),
  payload: TemplatesPayloadSchema,
});

export const TemplatesSaveResponseSchema = z.object({
  type: z.literal("templates.save.response"),
  payload: TemplatesPayloadSchema,
});

export const TemplatesDeleteResponseSchema = z.object({
  type: z.literal("templates.delete.response"),
  payload: TemplatesPayloadSchema,
});

export type JobOutcome = z.infer<typeof JobOutcomeSchema>;
export type JobOutcomeFilter = z.infer<typeof JobOutcomeFilterSchema>;
export type JobHistoryEntry = z.infer<typeof JobHistoryEntrySchema>;
export type TemplateSchedule = z.infer<typeof TemplateScheduleSchema>;
export type JobTemplate = z.infer<typeof JobTemplateSchema>;
export type JobTemplateInput = z.infer<typeof JobTemplateInputSchema>;
