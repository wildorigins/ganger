import { z } from "zod";
import { WaitingJobSchema } from "./planned-jobs.js";

/** A planned job the daemon holds until the parts it waits for are done and a slot is free. */
export const QueuedJobSchema = WaitingJobSchema.extend({
  /** The agent it will be, known before it starts so nobody loses sight of the job. */
  agentId: z.string(),
  /** Why the last try to start it failed; the daemon tries again by itself. */
  error: z.string().nullable(),
});
export type QueuedJob = z.infer<typeof QueuedJobSchema>;

export const JobQueueStateSchema = z.object({
  /** New jobs wait, from the queue and from schedules. Kept across a restart. */
  paused: z.boolean(),
  jobs: z.array(QueuedJobSchema),
});
export type JobQueueState = z.infer<typeof JobQueueStateSchema>;

const request = { requestId: z.string() };
const outcome = {
  requestId: z.string(),
  error: z.string().nullable(),
  queue: JobQueueStateSchema,
};

export const JobsQueueGetRequestSchema = z.object({
  type: z.literal("jobs.queue.get.request"),
  ...request,
  observe: z.boolean().optional(),
});
export const JobsQueueGetResponseSchema = z.object({
  type: z.literal("jobs.queue.get.response"),
  payload: z.object({
    requestId: z.string(),
    subscriptionId: z.string().optional(),
    queue: JobQueueStateSchema,
  }),
});
export const JobsQueueChangedSchema = z.object({
  type: z.literal("jobs.queue.changed"),
  payload: z.object({ subscriptionId: z.string(), queue: JobQueueStateSchema }),
});

/** Adding a job twice, or one that already started, changes nothing. */
export const JobsQueueAddRequestSchema = z.object({
  type: z.literal("jobs.queue.add.request"),
  ...request,
  jobs: z.array(WaitingJobSchema),
});
export const JobsQueueAddResponseSchema = z.object({
  type: z.literal("jobs.queue.add.response"),
  payload: z.object(outcome),
});

export const JobsQueueRemoveRequestSchema = z.object({
  type: z.literal("jobs.queue.remove.request"),
  ...request,
  id: z.string(),
});
export const JobsQueueRemoveResponseSchema = z.object({
  type: z.literal("jobs.queue.remove.response"),
  payload: z.object(outcome),
});

export const JobsQueueSetPausedRequestSchema = z.object({
  type: z.literal("jobs.queue.set_paused.request"),
  ...request,
  paused: z.boolean(),
});
export const JobsQueueSetPausedResponseSchema = z.object({
  type: z.literal("jobs.queue.set_paused.response"),
  payload: z.object(outcome),
});

/** Stops every agent and pauses new jobs, so nothing takes the freed slots. */
export const JobsStopAllRequestSchema = z.object({
  type: z.literal("jobs.stop_all.request"),
  ...request,
});
export const JobsStopAllResponseSchema = z.object({
  type: z.literal("jobs.stop_all.response"),
  payload: z.object({
    requestId: z.string(),
    error: z.string().nullable(),
    stopped: z.number().int(),
  }),
});
