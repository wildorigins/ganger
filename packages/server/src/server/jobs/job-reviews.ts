import type { Logger } from "pino";
import { PARENT_AGENT_ID_LABEL } from "@ganger/protocol/agent-labels";
import { JOB_LABELS } from "@ganger/protocol/jobs";
import type { AgentManager, ManagedAgent } from "../agent/agent-manager.js";
import { ROLE_LABELS } from "../settings-pages/mcp-servers.js";

/** Set on a job by the planner: the provider that reviews its work before it reaches Review. */
export const REVIEWED_BY_LABEL = JOB_LABELS.reviewedBy;
/** Set on a job once its reviewer has started, so it is reviewed once. */
const REVIEW_AGENT_LABEL = "ganger-review-agent";
/** Set on a job once the reviewer's findings went back to it. */
const REVIEW_SENT_LABEL = "ganger-review-sent";

// A reviewer reads and runs checks; it never changes the job's work.
const REVIEWER_LEVELS: Record<string, string> = {
  [JOB_LABELS.permission("edit")]: "never",
  [JOB_LABELS.permission("run")]: "allowed",
  [JOB_LABELS.permission("install")]: "never",
  [JOB_LABELS.permission("commit")]: "never",
  [JOB_LABELS.permission("push")]: "never",
};

export function buildReviewPrompt(jobTitle: string): string {
  return [
    `Review the work on this branch for the job "${jobTitle}".`,
    "Look at everything that changed against the branch it started from, including files not yet committed, and run the project's tests and checks.",
    "Do not change any files.",
    "Start your reply with a one-sentence verdict, then list each concrete problem: bugs, missing tests, and anything that does not do what the job asked.",
  ].join("\n");
}

export function buildFindingsPrompt(reviewer: string, findings: string): string {
  return [
    `${reviewer} reviewed your changes and said:`,
    "",
    findings.trim(),
    "",
    "Fix what it found and run the checks again, then say what you changed. If you disagree with a point, say why instead.",
  ].join("\n");
}

type ReviewAgentManager = Pick<
  AgentManager,
  "getAgent" | "createAgent" | "setLabels" | "getLastAssistantMessage"
>;

/**
 * The review a job asked for: once the job's agent has finished and the project's checks pass,
 * Ganger starts the reviewer agent (labelled `ganger-reviewer`) on the job's folder, and sends its
 * findings back to the job's agent once. Workers never start agents themselves.
 */
export class JobReviews {
  private readonly starting = new Set<string>();
  /** Jobs whose reviewer has finished, until what it found has reached them. */
  private readonly sending = new Set<string>();

  constructor(
    private readonly agentManager: ReviewAgentManager,
    private readonly runPrompt: (agentId: string, prompt: string) => Promise<void>,
    private readonly logger: Logger,
    /** A review started or ended in a way no agent's own state shows. */
    private readonly onChanged: () => void = () => {},
  ) {}

  /** True between a job's finish and its reviewer's start, and again until the findings arrive. */
  isUnderWay(jobId: string): boolean {
    return this.starting.has(jobId) || this.sending.has(jobId);
  }

  /** A reviewer that finished hands its findings to the job it reviewed. */
  onTurnCompleted(agent: ManagedAgent): void {
    if (!agent.labels[ROLE_LABELS.reviewer]) return;
    const jobId = agent.labels[PARENT_AGENT_ID_LABEL] ?? "";
    this.sending.add(jobId);
    void this.sendFindings(agent)
      .catch((error) => {
        this.logger.warn(
          { err: error, agentId: agent.id },
          "A review's findings did not reach the job",
        );
      })
      .finally(() => {
        this.sending.delete(jobId);
        this.onChanged();
      });
  }

  /**
   * Called once a job's work is ready to look at: its agent finished and the checks passed, or the
   * project has none. Reviewing earlier would judge work the checks are about to send back.
   */
  onReadyForReview(agent: ManagedAgent): void {
    if (agent.labels[ROLE_LABELS.reviewer]) return;
    const reviewer = agent.labels[REVIEWED_BY_LABEL];
    if (!reviewer || agent.labels[REVIEW_AGENT_LABEL] || this.starting.has(agent.id)) return;
    this.starting.add(agent.id);
    void this.startReview(agent, reviewer)
      .catch((error) => {
        this.logger.warn({ err: error, agentId: agent.id }, "A job's review did not start");
      })
      .finally(() => {
        this.starting.delete(agent.id);
        this.onChanged();
      });
  }

  private async startReview(job: ManagedAgent, provider: string): Promise<void> {
    const title = job.config.title?.trim() || "this job";
    const reviewer = await this.agentManager.createAgent(
      { provider, cwd: job.cwd, title: `Review: ${title}` },
      undefined,
      {
        labels: {
          [ROLE_LABELS.reviewer]: "1",
          [PARENT_AGENT_ID_LABEL]: job.id,
          ...REVIEWER_LEVELS,
        },
        initialTitle: `Review: ${title}`,
        workspaceId: job.workspaceId,
      },
    );
    await this.agentManager.setLabels(job.id, { [REVIEW_AGENT_LABEL]: reviewer.id });
    await this.runPrompt(reviewer.id, buildReviewPrompt(title));
  }

  private async sendFindings(reviewer: ManagedAgent): Promise<void> {
    const jobId = reviewer.labels[PARENT_AGENT_ID_LABEL];
    const job = jobId ? this.agentManager.getAgent(jobId) : null;
    if (!job || job.labels[REVIEW_SENT_LABEL]) return;
    const findings = await this.agentManager.getLastAssistantMessage(reviewer.id);
    if (!findings?.trim()) return;
    await this.agentManager.setLabels(job.id, { [REVIEW_SENT_LABEL]: "1" });
    await this.runPrompt(job.id, buildFindingsPrompt(reviewer.provider, findings));
  }
}
