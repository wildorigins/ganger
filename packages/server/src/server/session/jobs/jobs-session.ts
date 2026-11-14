import type pino from "pino";
import type {
  AgentSnapshotPayload,
  SessionInboundMessage,
  SessionOutboundMessage,
} from "../../messages.js";
import { buildJobHistory } from "../../jobs/job-history.js";
import type { JobsService } from "../../jobs/jobs-service.js";
import { TemplateError } from "../../jobs/template-store.js";

export interface JobsSessionHost {
  emit(msg: SessionOutboundMessage): void;
  /** Every agent the user can see, archived ones too. */
  listAgents(): Promise<AgentSnapshotPayload[]>;
  projectNameForWorkspace(workspaceId: string): Promise<string | null>;
}

type TemplatesRequest = Extract<
  SessionInboundMessage,
  { type: "templates.list.request" | "templates.save.request" | "templates.delete.request" }
>;

const RESPONSE_TYPE = {
  "templates.list.request": "templates.list.response",
  "templates.save.request": "templates.save.response",
  "templates.delete.request": "templates.delete.response",
} as const;

/** The Jobs and Templates pages' requests. */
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

  async handleTemplates(request: TemplatesRequest): Promise<void> {
    const type = RESPONSE_TYPE[request.type];
    try {
      let templates;
      if (request.type === "templates.save.request") {
        templates = await this.jobs.templates.save(request.template);
      } else if (request.type === "templates.delete.request") {
        templates = await this.jobs.templates.delete(request.id);
      } else {
        templates = await this.jobs.templates.list();
      }
      this.host.emit({ type, payload: { requestId: request.requestId, templates, error: null } });
    } catch (error) {
      if (!(error instanceof TemplateError)) {
        this.logger.error({ err: error, requestType: request.type }, "Template request failed");
      }
      const templates = await this.jobs.templates.list().catch(() => []);
      this.host.emit({
        type,
        payload: {
          requestId: request.requestId,
          templates,
          error: error instanceof Error ? error.message : String(error),
        },
      });
    }
  }
}
