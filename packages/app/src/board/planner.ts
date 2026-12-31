import type { PlanDraft, PlanDraftJob } from "@ganger/protocol/planned-jobs";

/** Drops one job and renumbers what the others wait for. */
export function removePlanJob(plan: PlanDraft, index: number): PlanDraft {
  const removed = index + 1;
  const renumber = (part: number) => (part > removed ? part - 1 : part);
  const jobs: PlanDraftJob[] = [];
  plan.jobs.forEach((job, i) => {
    if (i === index) return;
    jobs.push({
      key: job.key,
      title: job.title,
      description: job.description,
      provider: job.provider,
      after: job.after.filter((part) => part !== removed).map(renumber),
    });
  });
  return { title: plan.title, jobs };
}
