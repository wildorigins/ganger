import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  JobTemplateSchema,
  type JobTemplate,
  type JobTemplateInput,
  type TemplateSchedule,
} from "@ganger/protocol/jobs-messages";
import type { ScheduleCadence } from "@ganger/protocol/schedule/types";
import { writeJsonFileAtomic } from "../atomic-file.js";
import type { ScheduleService } from "../schedule/service.js";

const TemplatesFileSchema = z.object({
  templates: z.array(JobTemplateSchema).default([]),
});

export type TemplateSchedules = Pick<ScheduleService, "create" | "update" | "delete">;

export class TemplateError extends Error {}

/** A cron line for the schedule: minute, hour, any date, any month, the chosen days. */
export function templateCadence(schedule: TemplateSchedule, timezone: string): ScheduleCadence {
  const [hour, minute] = schedule.time.split(":").map(Number);
  const days = [...new Set<number>(schedule.days)].sort((a, b) => a - b);
  const dayField = days.length === 0 || days.length === 7 ? "*" : days.join(",");
  return {
    type: "cron",
    expression: `${minute} ${hour} * * ${dayField}`,
    timezone,
  };
}

function localTimezone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

function normalizeInput(input: JobTemplateInput): JobTemplateInput {
  const name = input.name.trim();
  const prompt = input.prompt.trim();
  if (!name) throw new TemplateError("Give the template a name.");
  if (!prompt) throw new TemplateError("Say what the job should do.");
  if (!input.provider.trim()) throw new TemplateError("Pick an agent for the template.");
  if (input.schedule && !input.projectRoot) {
    throw new TemplateError("Pick a project so the schedule knows where to run.");
  }
  if (input.schedule && input.schedule.days.length === 0) {
    throw new TemplateError("Pick at least one day for the schedule.");
  }
  return {
    ...input,
    name,
    prompt,
    description: input.description.trim(),
    model: input.model?.trim() || null,
  };
}

/**
 * Templates live in `templates.json`. A template with a schedule owns one entry under Schedules,
 * which starts a new job from it in its own worktree at the chosen times.
 */
export class TemplateStore {
  private readonly filePath: string;
  private readonly schedules: TemplateSchedules;
  private readonly timezone: () => string;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(options: {
    gangerHome: string;
    schedules: TemplateSchedules;
    timezone?: () => string;
  }) {
    this.filePath = path.join(options.gangerHome, "templates.json");
    this.schedules = options.schedules;
    this.timezone = options.timezone ?? localTimezone;
  }

  async list(): Promise<JobTemplate[]> {
    try {
      const raw = JSON.parse(await readFile(this.filePath, "utf8"));
      return TemplatesFileSchema.parse(raw).templates;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
  }

  private async write(templates: JobTemplate[]): Promise<void> {
    await writeJsonFileAtomic(this.filePath, { templates });
  }

  /** Serialises changes, so two saves never read the same file and lose one of them. */
  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  save(rawInput: JobTemplateInput): Promise<JobTemplate[]> {
    return this.exclusive(async () => {
      const input = normalizeInput(rawInput);
      const templates = await this.list();
      const now = new Date().toISOString();
      const existing = input.id ? templates.find((entry) => entry.id === input.id) : undefined;
      if (input.id && !existing) throw new TemplateError("That template no longer exists.");
      const id = existing?.id ?? randomBytes(6).toString("hex");
      const scheduleId = await this.syncSchedule({
        name: input.name,
        prompt: input.prompt,
        provider: input.provider,
        model: input.model,
        projectRoot: input.projectRoot,
        schedule: input.schedule,
        scheduleId: existing?.scheduleId ?? null,
      });
      const template: JobTemplate = {
        id,
        name: input.name,
        description: input.description,
        prompt: input.prompt,
        provider: input.provider,
        model: input.model,
        projectRoot: input.projectRoot,
        schedule: input.schedule,
        scheduleId,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };
      const next = existing
        ? templates.map((entry) => (entry.id === id ? template : entry))
        : [...templates, template];
      await this.write(next);
      return next;
    });
  }

  /** Puts in, or with null takes out, a template kept the same as on another PC. */
  async replace(id: string, template: JobTemplate | null): Promise<void> {
    await this.exclusive(async () => {
      const templates = await this.list();
      const at = templates.findIndex((entry) => entry.id === id);
      if (template) templates.splice(at === -1 ? templates.length : at, 1, { ...template, id });
      else if (at !== -1) templates.splice(at, 1);
      await this.write(templates);
    });
  }

  delete(id: string): Promise<JobTemplate[]> {
    return this.exclusive(async () => {
      const templates = await this.list();
      const existing = templates.find((entry) => entry.id === id);
      if (!existing) return templates;
      if (existing.scheduleId) await this.removeSchedule(existing.scheduleId);
      const next = templates.filter((entry) => entry.id !== id);
      await this.write(next);
      return next;
    });
  }

  private async removeSchedule(scheduleId: string): Promise<void> {
    try {
      await this.schedules.delete(scheduleId);
    } catch {
      // Already removed from Schedules by hand; the template only forgets it.
    }
  }

  private async syncSchedule(input: {
    name: string;
    prompt: string;
    provider: string;
    model: string | null;
    projectRoot: string | null;
    schedule: TemplateSchedule | null;
    scheduleId: string | null;
  }): Promise<string | null> {
    if (!input.schedule || !input.projectRoot) {
      if (input.scheduleId) await this.removeSchedule(input.scheduleId);
      return null;
    }
    const cadence = templateCadence(input.schedule, this.timezone());
    if (input.scheduleId) {
      try {
        await this.schedules.update({
          id: input.scheduleId,
          name: input.name,
          prompt: input.prompt,
          cadence,
          newAgentConfig: {
            provider: input.provider,
            model: input.model,
            cwd: input.projectRoot,
            isolation: "worktree",
          },
        });
        return input.scheduleId;
      } catch {
        // Deleted under Schedules since; make it again below.
      }
    }
    const created = await this.schedules.create({
      name: input.name,
      prompt: input.prompt,
      cadence,
      target: {
        type: "new-agent",
        config: {
          provider: input.provider,
          cwd: input.projectRoot,
          isolation: "worktree",
          title: input.name,
          ...(input.model ? { model: input.model } : {}),
        },
      },
    });
    return created.id;
  }
}
