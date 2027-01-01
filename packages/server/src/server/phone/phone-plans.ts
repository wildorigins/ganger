import { randomUUID } from "node:crypto";
import type { Logger } from "pino";
import type { DaemonClient } from "@ganger/client/internal/daemon-client";
import { runPlanner } from "@ganger/protocol/job-planner";
import { buildWaitingJobs, singleJobPlan, type PlanDraft } from "@ganger/protocol/planned-jobs";
import type { JobQueue } from "../jobs/job-queue.js";
import type { PhoneDirectory, PhoneProject } from "./phone-directory.js";
import { clip, PhoneError } from "./phone-types.js";

const MAX_PLANS = 20;
const TITLE_LIMIT = 300;
const TEXT_LIMIT = 4000;

export interface PhonePlanEvent {
  planId: string;
  error: string | null;
  title: string;
  jobs: { title: string; description: string; after: number[] }[];
}

interface Plan {
  id: string;
  deviceId: string;
  goal: string;
  project: PhoneProject;
  draft: PlanDraft | null;
  error: string | null;
  /** Once the user has said to start it, a second ask gets the same answer. */
  started: Promise<void> | null;
}

/**
 * Jobs a phone asks for. A plan waits here for the user's word, for as long as the daemon runs,
 * and is told again to a phone that comes back before it was decided.
 */
export class PhonePlans {
  private readonly plans = new Map<string, Plan>();

  constructor(
    private readonly options: {
      client: () => Promise<DaemonClient>;
      queue: Pick<JobQueue, "add">;
      directory: PhoneDirectory;
      tell: (deviceId: string, plan: PhonePlanEvent) => void;
      logger: Pick<Logger, "warn">;
    },
  ) {}

  /** Undecided plans, for a phone that has just connected. */
  ready(deviceId: string): PhonePlanEvent[] {
    return [...this.plans.values()]
      .filter((plan) => plan.deviceId === deviceId && !plan.started && isDone(plan))
      .map(eventOf);
  }

  async newJob(
    deviceId: string,
    input: { text: string; project: string; agent: string; split: boolean },
  ): Promise<{ id: string } | { planId: string }> {
    const { directory } = this.options;
    const project = await directory.project(input.project);
    if (!project) throw new PhoneError("not_found", "There is no such project on this PC");
    if (!(await directory.hasAgent(input.agent))) {
      throw new PhoneError("not_found", "That agent is not set up on this PC");
    }
    if (!input.split) {
      const id = await this.start(project, singleJobPlan(input.text, input.agent), input.text);
      return { id };
    }
    const plan: Plan = {
      id: randomUUID(),
      deviceId,
      goal: input.text,
      project,
      draft: null,
      error: null,
      started: null,
    };
    this.keep(plan);
    void this.think(plan, input.agent);
    return { planId: plan.id };
  }

  startPlan(deviceId: string, planId: string): Promise<void> {
    const plan = this.find(deviceId, planId);
    const { draft } = plan;
    if (!draft) throw new PhoneError("conflict", "That plan is not ready");
    plan.started ??= this.start(plan.project, draft, plan.goal).then(
      () => undefined,
      (error: unknown) => {
        plan.started = null;
        throw error;
      },
    );
    return plan.started;
  }

  discard(deviceId: string, planId: string): void {
    this.plans.delete(this.find(deviceId, planId).id);
  }

  private find(deviceId: string, planId: string): Plan {
    const plan = this.plans.get(planId);
    if (plan?.deviceId !== deviceId) throw new PhoneError("not_found", "There is no such plan");
    return plan;
  }

  private keep(plan: Plan): void {
    this.plans.set(plan.id, plan);
    if (this.plans.size > MAX_PLANS) this.plans.delete(this.plans.keys().next().value!);
  }

  private async think(plan: Plan, agent: string): Promise<void> {
    const planner = this.options.directory.planner(agent);
    try {
      plan.draft = await runPlanner(await this.options.client(), {
        goal: plan.goal,
        provider: planner,
        jobProvider: agent,
        cwd: plan.project.repoRoot,
      });
      if (!plan.draft) plan.error = "failed";
    } catch (error) {
      plan.error = "failed";
      this.options.logger.warn({ err: error }, "A phone's plan could not be made");
    }
    // Discarded meanwhile.
    if (this.plans.get(plan.id) !== plan) return;
    this.options.tell(plan.deviceId, eventOf(plan));
    if (plan.error) this.plans.delete(plan.id);
  }

  /** Hands the jobs to the queue, which starts what can start, and names the first one. */
  private async start(project: PhoneProject, plan: PlanDraft, goal: string): Promise<string> {
    const isSingle = plan.jobs.length === 1;
    const jobs = buildWaitingJobs({
      plan,
      jobs: plan.jobs,
      project,
      goal,
      reviewer: null,
      ownWorkspace: project.isGit,
      // One job the user asks for now starts now, as one typed on the PC does.
      ignoreSlots: isSingle,
    });
    if (isSingle) jobs[0]!.prompt = plan.jobs[0]!.description || goal;
    const [first] = await this.options.queue.add(jobs);
    if (!first) throw new Error("The job did not reach the queue");
    return first.agentId;
  }
}

function isDone(plan: Plan): boolean {
  return plan.draft !== null || plan.error !== null;
}

function eventOf(plan: Plan): PhonePlanEvent {
  return {
    planId: plan.id,
    error: plan.error,
    title: clip(plan.draft?.title ?? "", TITLE_LIMIT),
    jobs: (plan.draft?.jobs ?? []).map((job) => ({
      title: clip(job.title, TITLE_LIMIT),
      description: clip(job.description, TEXT_LIMIT),
      after: job.after,
    })),
  };
}
