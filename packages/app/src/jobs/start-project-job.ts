import type { DaemonClient } from "@ganger/client/internal/daemon-client";

export interface ProjectJobRequest {
  projectId: string;
  repoRoot: string;
  title: string;
  prompt: string;
  provider: string;
  model?: string | null;
  labels?: Record<string, string>;
}

function slugify(text: string): string {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return slug || "job";
}

function shortId(): string {
  return Math.random().toString(36).slice(2, 8);
}

/**
 * Starts a job the way the Board does: its own worktree of the project, so it can be merged or
 * thrown away, with the project's setup script run first. It shows on the Board at once.
 */
export async function startProjectJob(client: DaemonClient, job: ProjectJobRequest) {
  const id = shortId();
  const payload = await client.createWorkspace({
    idempotencyKey: `job-${Date.now().toString(36)}-${id}`,
    title: job.title,
    source: {
      kind: "worktree",
      cwd: job.repoRoot,
      projectId: job.projectId,
      worktreeSlug: `${slugify(job.title)}-${id}`,
    },
    agent: {
      provider: job.provider,
      // The daemon moves the agent into the new worktree; it still wants the project folder here.
      cwd: job.repoRoot,
      ...(job.model ? { model: job.model } : {}),
      title: job.title,
      initialPrompt: job.prompt,
      labels: job.labels ?? {},
    },
  });
  if (payload.error) throw new Error(payload.error);
  return payload;
}
