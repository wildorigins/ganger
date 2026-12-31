import { access, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { Logger } from "pino";
import { MOVED_TO_LABEL, OTHER_VERSION_LABEL } from "@ganger/protocol/agent-labels";
import type { AgentManager } from "../agent/agent-manager.js";
import { ensureAgentLoaded } from "../agent/agent-loading.js";
import {
  parseStoredAgentRecord,
  type AgentStorage,
  type StoredAgentRecord,
} from "../agent/agent-storage.js";
import type { ProviderSnapshotManager } from "../agent/provider-snapshot-manager.js";
import { claudeConfigDir } from "../agent/providers/claude/project-dir.js";
import type { JobSupervisor } from "../jobs/job-supervisor.js";
import type { JobsService } from "../jobs/jobs-service.js";
import type { WorkspaceProvisioningService } from "../session/workspace-provisioning/workspace-provisioning-service.js";
import type { ProjectRegistry, WorkspaceRegistry } from "../workspace-registry.js";
import { runGitCommand } from "../../utils/run-git-command.js";
import { computeWorktreePath, slugify } from "../../utils/worktree.js";
import { writeGangerWorktreeMetadata } from "../../utils/worktree-metadata.js";
import type { ChatFamily } from "./chat-files.js";
import { identifyProject, JobCannotTravelError, readRootCommits } from "./job-git-copy.js";
import { movePathsInValue } from "./move-paths.js";
import type { JobHost, JobOnThisPc } from "./share-service.js";
import {
  ProjectIdentitySchema,
  type JobManifest,
  type JobSecrets,
  type Peer,
  type ProjectIdentity,
  type Staged,
} from "./shared-job-store.js";

const STEP_LIMIT_MS = 3 * 60_000;
const STEP_CHECK_MS = 250;

export interface GangerJobHostOptions {
  agentManager: AgentManager;
  agentStorage: AgentStorage;
  supervisor: Pick<JobSupervisor, "exportRecord" | "importRecord">;
  jobs: Pick<JobsService, "records">;
  projects: ProjectRegistry;
  workspaces: WorkspaceRegistry;
  provisioning: Pick<
    WorkspaceProvisioningService,
    "createWorkspaceForWorktree" | "findOrCreateProjectForDirectory"
  >;
  providers: Pick<ProviderSnapshotManager, "getProvider" | "getProviderLabel">;
  /** The built-in provider one is based on, or itself. */
  baseProvider: (provider: string) => string;
  runPrompt: (agentId: string) => Promise<void>;
  workspacesChanged: (workspaceIds: string[]) => Promise<void>;
  peerOf: (agentId: string) => Peer | null;
  self: () => Peer;
  gangerHome: string;
  worktreesRoot?: string;
  logger: Logger;
}

const FAMILIES: Record<string, ChatFamily> = {
  claude: "claude",
  codex: "codex",
  gemini: "gemini",
};

/** Ganger's own agents, workspaces and projects, as the sharing sees them. */
export class GangerJobHost implements JobHost {
  static readonly projectSchema = ProjectIdentitySchema;
  private readonly roots = new Map<string, string[]>();

  constructor(private readonly options: GangerJobHostOptions) {}

  async find(agentId: string): Promise<JobOnThisPc> {
    const { agentStorage, agentManager } = this.options;
    const record = await agentStorage.get(agentId);
    if (!record || record.internal) throw new Error("This job isn't on this PC.");
    const live = agentManager.getAgent(agentId);
    const persistence = live?.persistence ?? record.persistence;
    return {
      agentId,
      title: record.title ?? null,
      family: this.familyOf(record.provider),
      sessionId: persistence?.sessionId || null,
      env: this.envOf(record.launchEnv),
      cwd: record.cwd,
      ...(await this.placeOf(record)),
      working: live?.lifecycle === "running",
      record: { ...record, persistence },
      records: {
        run: await this.options.supervisor.exportRecord(agentId),
        job: this.options.jobs.records.get(agentId),
      },
    };
  }

  private async placeOf(record: StoredAgentRecord) {
    const { workspaces, projects } = this.options;
    const workspace = record.workspaceId ? await workspaces.get(record.workspaceId) : null;
    const project = workspace ? await projects.get(workspace.projectId) : null;
    const root = await topFolder(record.cwd);
    const projectRoot = workspace?.mainRepoRoot ?? (await mainCheckout(record.cwd));
    return {
      root,
      projectRoot,
      projectName: project?.customName ?? project?.displayName ?? path.basename(projectRoot),
      projectKey: project?.projectKey ?? null,
      baseBranch: workspace?.baseBranch ?? null,
    };
  }

  async settle(agentId: string): Promise<boolean> {
    const { agentManager } = this.options;
    const agent = agentManager.getAgent(agentId);
    const working = agent?.lifecycle === "running";
    if (working) {
      const until = Date.now() + STEP_LIMIT_MS;
      while (Date.now() < until && this.isInStep(agentId)) await sleep(STEP_CHECK_MS);
      if (agentManager.getAgent(agentId)?.lifecycle === "running") {
        const result = await agentManager.cancelAgentRun(agentId);
        if (result.status === "refused")
          throw new Error("The agent didn't stop, so the job stays.");
      }
    }
    if (agentManager.getAgent(agentId)) await agentManager.closeAgent(agentId);
    await agentManager.waitForAgentClose(agentId);
    return working;
  }

  /** In the middle of a command or an edit, and not one that waits for the user's answer. */
  private isInStep(agentId: string): boolean {
    const { agentManager } = this.options;
    const agent = agentManager.getAgent(agentId);
    if (agent?.lifecycle !== "running" || agent.pendingPermissions.size > 0) return false;
    return agentManager
      .getTimeline(agentId)
      .slice(-50)
      .some((item) => item.type === "tool_call" && item.status === "running");
  }

  async resume(agentId: string, working: boolean): Promise<void> {
    const { agentManager, agentStorage, logger } = this.options;
    await ensureAgentLoaded(agentId, { agentManager, agentStorage, logger });
    if (working) await this.options.runPrompt(agentId);
  }

  async retire(agentId: string, as: "moved" | "other-version"): Promise<void> {
    const { agentManager, agentStorage, workspaces } = this.options;
    const record = await agentStorage.get(agentId);
    if (!record) return;
    const name = this.options.peerOf(agentId)?.name ?? "";
    const label = as === "moved" ? MOVED_TO_LABEL : OTHER_VERSION_LABEL;
    const archivedAt = new Date().toISOString();
    if (agentManager.getAgent(agentId)) await agentManager.closeAgent(agentId);
    await agentStorage.upsert({
      ...(await agentStorage.get(agentId))!,
      labels: { ...record.labels, [label]: name },
    });
    await agentManager.archiveSnapshot(agentId, archivedAt);
    if (!record.workspaceId) return;
    const others = (await agentStorage.listByWorkspace(record.workspaceId)).filter(
      (other) => other.id !== agentId && !other.archivedAt,
    );
    if (others.length > 0) return;
    // Only the record: the folder keeps what git ignores, for when the job comes back.
    await workspaces.archive(record.workspaceId, archivedAt);
    await this.options.workspacesChanged([record.workspaceId]);
  }

  async refusal(manifest: Pick<JobManifest, "agent" | "family">): Promise<string | null> {
    const { providers } = this.options;
    const provider = String(manifest.agent.provider);
    const here = this.options.self().name;
    const entry = await providers.getProvider({ provider, wait: true }).catch(() => null);
    if (!entry || !entry.enabled) return `${provider} isn't set up on ${here}.`;
    const label = providers.getProviderLabel(provider);
    if (entry.signInRequired) return `${label} isn't signed in on ${here}.`;
    if (entry.status !== "ready") return `${label} isn't ready on ${here}.`;
    if (provider === "claude" && !(await hasClaudeSignIn())) {
      return `${label} isn't signed in on ${here}.`;
    }
    return null;
  }

  async findProject(manifest: Pick<JobManifest, "project">): Promise<string | null> {
    const { key, rootCommits } = manifest.project;
    const known = (await this.options.projects.list()).filter(
      (project) => !project.archivedAt && project.kind === "git",
    );
    if (key?.startsWith("remote:")) {
      const same = known.find((project) => project.projectKey === key);
      if (same && (await isFolder(same.rootPath))) return mainCheckout(same.rootPath);
    }
    if (rootCommits.length === 0) return null;
    for (const project of known) {
      if (await this.hasRoots(project.rootPath, rootCommits)) return mainCheckout(project.rootPath);
    }
    const likely = this.likelyFolder(manifest);
    return likely && (await this.hasRoots(likely, rootCommits)) ? likely : null;
  }

  /** Null for a folder this PC has no git project in. */
  async describeProject(folder: string): Promise<ProjectIdentity | null> {
    const project = (await this.options.projects.list()).find((entry) => entry.rootPath === folder);
    const name = project?.customName ?? project?.displayName ?? path.basename(folder);
    const identity = await identifyProject({
      root: folder,
      name,
      key: project?.projectKey ?? null,
    }).catch(() => null);
    return identity && (identity.key || identity.rootCommits.length > 0) ? identity : null;
  }

  private likelyFolder(manifest: Pick<JobManifest, "project">): string | null {
    const { homePath } = manifest.project;
    return homePath ? path.join(os.homedir(), homePath) : null;
  }

  private async hasRoots(folder: string, wanted: readonly string[]): Promise<boolean> {
    if (!(await isFolder(folder))) return false;
    const roots = this.roots.get(folder) ?? (await readRootCommits(folder).catch(() => []));
    if (roots.length > 0) this.roots.set(folder, roots);
    return roots.length === wanted.length && roots.every((commit, at) => commit === wanted[at]);
  }

  async createProject(manifest: JobManifest, commits: string): Promise<string> {
    const { project, git } = manifest;
    const wanted =
      this.likelyFolder(manifest) ?? path.join(os.homedir(), "Projects", slugify(project.name));
    let folder = wanted;
    for (let copy = 2; await isFolder(folder); copy += 1) folder = `${wanted}-${copy}`;
    const base = git.base ?? { branch: "main", commit: git.head };
    const run = (args: string[]) => runGitCommand(args, { cwd: folder, timeout: 10 * 60_000 });
    await runGitCommand(["init", "--quiet", "-b", base.branch, folder], { cwd: os.homedir() });
    await run(["fetch", "--quiet", commits, "+refs/ganger/*:refs/ganger/*"]);
    await run(["reset", "--quiet", "--hard", base.commit]);
    if (project.remoteUrl) await run(["remote", "add", "origin", project.remoteUrl]);
    await this.options.provisioning.findOrCreateProjectForDirectory(folder);
    return folder;
  }

  async folderFor(manifest: JobManifest, projectRoot: string): Promise<string> {
    const name = slugify(path.basename(manifest.folders.root)) || "job";
    for (let copy = 1; ; copy += 1) {
      const folder = await computeWorktreePath(
        projectRoot,
        copy === 1 ? name : `${name}-${copy}`,
        this.options.gangerHome,
        this.options.worktreesRoot,
      );
      if (!(await isFolder(folder))) return folder;
    }
  }

  async adopt(input: {
    manifest: JobManifest;
    secrets: JobSecrets;
    staged: Staged;
  }): Promise<void> {
    const { manifest, secrets, staged } = input;
    const { agentManager, agentStorage, supervisor, jobs } = this.options;
    const { agentId, folders } = manifest;
    const workspaceId = await this.workspaceFor(manifest, staged);
    const moved = movePathsInValue(manifest.agent, [
      { from: folders.root, to: staged.root },
      { from: folders.project, to: staged.repo },
    ]) as StoredAgentRecord;
    const labels = { ...moved.labels };
    delete labels[MOVED_TO_LABEL];
    delete labels[OTHER_VERSION_LABEL];
    const record = parseStoredAgentRecord({
      ...moved,
      id: agentId,
      cwd: staged.cwd,
      workspaceId,
      labels,
      ...(moved.config
        ? { config: { ...moved.config, mcpServers: secrets.mcpServers ?? null } }
        : {}),
      ...(secrets.launchEnv ? { launchEnv: secrets.launchEnv } : {}),
      lastStatus: "closed",
      resumeOnStartup: false,
      archivedAt: null,
      internal: false,
    });
    if (agentManager.getAgent(agentId)) await agentManager.closeAgent(agentId);
    await agentManager.unarchiveSnapshot(agentId, { workspaceId });
    // What this PC remembers of the chat ends where the job left it.
    await agentManager.deleteAgentState(agentId);
    await agentStorage.upsert(record);
    await supervisor.importRecord(agentId, manifest.records.run);
    const { job } = manifest.records;
    if (job && typeof job === "object") {
      jobs.records.update(agentId, (current) => ({
        ...current,
        ...(movePathsInValue(job, [{ from: folders.project, to: staged.repo }]) as typeof current),
        agentId,
        outcome: null,
      }));
    }
    await this.options.workspacesChanged([workspaceId]);
  }

  private async workspaceFor(manifest: JobManifest, staged: Staged): Promise<string> {
    const { workspaces, provisioning } = this.options;
    const known = (await workspaces.listAll()).find((entry) => entry.cwd === staged.cwd);
    if (known) {
      await workspaces.update(known.workspaceId, (entry) => ({ ...entry, archivedAt: null }));
      return known.workspaceId;
    }
    const branch = await runGitCommand(["branch", "--show-current"], { cwd: staged.root });
    const base = manifest.git.base?.branch ?? null;
    if (base) await writeGangerWorktreeMetadata(staged.root, { baseRefName: base });
    const project = await provisioning.findOrCreateProjectForDirectory(staged.repo);
    const workspace = await provisioning.createWorkspaceForWorktree({
      sourceCwd: staged.repo,
      projectId: project.projectId,
      repoRoot: staged.repo,
      cwd: staged.cwd,
      worktreeRoot: staged.root,
      branch: branch.stdout.trim() || null,
      baseBranch: base,
      title: manifest.title,
      expectsInitialAgent: true,
    });
    return workspace.workspaceId;
  }

  env(manifest: Pick<JobManifest, "agent">): NodeJS.ProcessEnv {
    return this.envOf((manifest.agent as { launchEnv?: Record<string, string> }).launchEnv);
  }

  private envOf(launchEnv: Record<string, string> | undefined): NodeJS.ProcessEnv {
    return { ...process.env, ...launchEnv };
  }

  private familyOf(provider: string): ChatFamily | null {
    return FAMILIES[this.options.baseProvider(provider)] ?? null;
  }
}

async function topFolder(cwd: string): Promise<string> {
  const result = await runGitCommand(["rev-parse", "--show-toplevel"], {
    cwd,
    acceptExitCodes: [0, 128],
  });
  if (result.exitCode !== 0) {
    throw new JobCannotTravelError("This project isn't in git, so its jobs can't move.");
  }
  return result.stdout.trim();
}

/** The checkout a worktree belongs to, which is where new worktrees are made from. */
async function mainCheckout(cwd: string): Promise<string> {
  const listed = await runGitCommand(["worktree", "list", "--porcelain"], { cwd });
  const first = listed.stdout.split("\n")[0] ?? "";
  return first.startsWith("worktree ") ? first.slice("worktree ".length) : topFolder(cwd);
}

function isFolder(folder: string): Promise<boolean> {
  return access(folder).then(
    () => true,
    () => false,
  );
}

/** Claude Code starts without a sign-in and only fails at its first turn, which is too late. */
async function hasClaudeSignIn(env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  if (env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN || env.CLAUDE_CODE_OAUTH_TOKEN) return true;
  if (process.platform === "darwin") return true;
  try {
    const file = path.join(claudeConfigDir(env), ".credentials.json");
    const { claudeAiOauth } = JSON.parse(await readFile(file, "utf8")) as {
      claudeAiOauth?: { refreshToken?: string; accessToken?: string };
    };
    return Boolean(claudeAiOauth?.refreshToken || claudeAiOauth?.accessToken);
  } catch {
    return false;
  }
}
