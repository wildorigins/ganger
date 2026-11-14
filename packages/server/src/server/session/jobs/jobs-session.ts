import type pino from "pino";
import type {
  AgentSnapshotPayload,
  SessionInboundMessage,
  SessionOutboundMessage,
} from "../../messages.js";
import { buildJobHistory } from "../../jobs/job-history.js";
import type { JobsService } from "../../jobs/jobs-service.js";

export interface JobsSessionHost {
  emit(msg: SessionOutboundMessage): void;
  /** Every agent the user can see, archived ones too. */
  listAgents(): Promise<AgentSnapshotPayload[]>;
  projectNameForWorkspace(workspaceId: string): Promise<string | null>;
}

/** The Jobs page's requests. */
export class JobsSession {
  private readonly host: JobsSessionHost;
  private readonly jobs: JobsService;
  private readonly logger: pino.Logger;

  constructor(options: { host: JobsSessionHost; jobs: JobsService; logger: pino.Logger }) {
    this.host = options.host;
    this.jobs = options.jobs;
    this.logger = options.logger;
  }

  async handleJobsList(
    request: Extract<SessionInboundMessage, { type: "jobs.list.request" }>,
  ): Promise<void> {
    try {
      const agents = await this.host.listAgents();
      const names = new Map<string, string | null>();
      await Promise.all(
        [...new Set(agents.map((agent) => agent.workspaceId).filter(Boolean))].map(async (id) => {
          names.set(id!, await this.host.projectNameForWorkspace(id!).catch(() => null));
        }),
      );
      const records = new Map(this.jobs.records.all().map((record) => [record.agentId, record]));
      const jobs = buildJobHistory({
        agents,
        records,
        projectNameFor: (agent) =>
          agent.workspaceId ? (names.get(agent.workspaceId) ?? null) : null,
        query: request.query,
        outcome: request.outcome,
        limit: request.limit,
      });
      this.host.emit({
        type: "jobs.list.response",
        payload: { requestId: request.requestId, jobs, error: null },
      });
    } catch (error) {
      this.logger.error({ err: error }, "Listing jobs failed");
      this.host.emit({
        type: "jobs.list.response",
        payload: {
          requestId: request.requestId,
          jobs: [],
          error: error instanceof Error ? error.message : String(error),
        },
      });
    }
  }
}
