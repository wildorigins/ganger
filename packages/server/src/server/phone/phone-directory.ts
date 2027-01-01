import type { DaemonClient } from "@ganger/client/internal/daemon-client";
import { agentName } from "@ganger/protocol/agent-names";
import type { PlannerProject } from "@ganger/protocol/planned-jobs";
import type { Directory } from "./job-view.js";

const FRESH_MS = 20_000;

export interface PhoneProject extends PlannerProject {
  isGit: boolean;
}

interface Known {
  view: Directory;
  projects: PhoneProject[];
  roles: { planner: string | null; worker: string | null };
}

const NOTHING: Known = {
  view: { projects: [], project: null, agents: [], agent: null },
  projects: [],
  roles: { planner: null, worker: null },
};

/** The projects and agents a new job can have. Read again now and then while a phone looks. */
export class PhoneDirectory {
  private known = NOTHING;
  private readAt = 0;
  private reading: Promise<void> | null = null;

  constructor(
    private readonly options: {
      client: () => Promise<DaemonClient>;
      serverId: string;
      /** The newest job's project, which the next job is most likely for. */
      lastProjectName: () => string | null;
      onError: (error: unknown) => void;
    },
  ) {}

  current(): Directory {
    const { view } = this.known;
    const last = this.options.lastProjectName();
    const project = view.projects.find((entry) => entry.name === last) ?? view.projects[0];
    return { ...view, project: project?.id ?? null };
  }

  /** What is known now, and a look for anything newer. `true` when that found something new. */
  async refresh(options: { now?: boolean } = {}): Promise<boolean> {
    if (!options.now && Date.now() - this.readAt < FRESH_MS) return false;
    const before = JSON.stringify(this.known);
    this.reading ??= this.read().finally(() => {
      this.reading = null;
    });
    await this.reading;
    return JSON.stringify(this.known) !== before;
  }

  async project(id: string): Promise<PhoneProject | null> {
    const find = () => this.known.projects.find((entry) => entry.projectId === id) ?? null;
    if (!find()) await this.refresh({ now: true });
    return find();
  }

  async hasAgent(provider: string): Promise<boolean> {
    const has = () => this.known.view.agents.some((entry) => entry.id === provider);
    if (!has()) await this.refresh({ now: true });
    return has();
  }

  planner(jobProvider: string): string {
    const { planner } = this.known.roles;
    const isHere = this.known.view.agents.some((entry) => entry.id === planner);
    return planner && isHere ? planner : jobProvider;
  }

  private async read(): Promise<void> {
    try {
      const client = await this.options.client();
      const [listed, snapshot, roles] = await Promise.all([
        client.listProjects(),
        client.getProvidersSnapshot(),
        client.getJobRoles(),
      ]);
      const projects = listed.projects.map((project): PhoneProject => {
        const name = project.projectCustomName || project.projectDisplayName;
        return {
          key: project.projectKey ?? project.projectId,
          name,
          serverId: this.options.serverId,
          projectId: project.projectId,
          repoRoot: project.projectRootPath,
          isGit: project.projectKind === "git",
        };
      });
      const agents = snapshot.entries
        .filter((entry) => entry.enabled !== false && entry.status !== "unavailable")
        .map((entry) => ({ id: entry.provider, name: agentName(entry) }));
      const roleOf = (role: { provider: string } | null | undefined) =>
        agents.some((agent) => agent.id === role?.provider) ? role!.provider : null;
      const planner = roleOf(roles.planner);
      const worker = roleOf(roles.worker);
      this.known = {
        projects,
        roles: { planner, worker },
        view: {
          projects: projects.map(({ projectId, name }) => ({ id: projectId, name })),
          project: null,
          agents,
          agent: worker ?? planner ?? agents[0]?.id ?? null,
        },
      };
      this.readAt = Date.now();
    } catch (error) {
      this.options.onError(error);
    }
  }
}
