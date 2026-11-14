import { access } from "node:fs/promises";
import type { Logger } from "pino";
import { deleteGangerWorktree, resolveGangerWorktreesBaseRoot } from "../../utils/worktree.js";
import { runGitCommand } from "../../utils/run-git-command.js";
import type { AgentStorage } from "../agent/agent-storage.js";
import type { PersistedWorkspaceRecord, WorkspaceRegistry } from "../workspace-registry.js";
import { StorageService, type StorageWorkspace } from "./storage.js";
import type { SettingsPagesStore } from "./settings-store.js";

/**
 * True when the job's branch is in the branch it started from, however it got there, or when the
 * daemon archived it because its pull request merged.
 */
async function isWorkspaceMerged(record: PersistedWorkspaceRecord): Promise<boolean> {
  if (record.autoArchivedChangeRequestUrl) return true;
  if (!record.branch || !record.baseBranch || !record.mainRepoRoot) return false;
  const result = await runGitCommand(
    ["merge-base", "--is-ancestor", record.branch, record.baseBranch],
    { cwd: record.mainRepoRoot, timeout: 30_000, acceptExitCodes: [0, 1] },
  );
  return result.exitCode === 0;
}

async function storageWorkspace(record: PersistedWorkspaceRecord): Promise<StorageWorkspace> {
  const folder =
    record.kind === "worktree" && record.isGangerOwnedWorktree
      ? (record.worktreeRoot ?? record.cwd)
      : null;
  const present =
    folder !== null &&
    (await access(folder).then(
      () => true,
      () => false,
    ));
  return {
    workspaceId: record.workspaceId,
    folder: present ? folder : null,
    archivedAt: record.archivedAt,
    merged: () => isWorkspaceMerged(record),
  };
}

export function createStorageService(input: {
  gangerHome: string;
  worktreesRoot: string | undefined;
  settingsPages: SettingsPagesStore;
  workspaceRegistry: WorkspaceRegistry;
  agentStorage: AgentStorage;
  logger: Logger;
}): StorageService {
  const { gangerHome, workspaceRegistry, agentStorage } = input;
  const records = new Map<string, PersistedWorkspaceRecord>();
  return new StorageService({
    gangerHome,
    worktreesRoot: resolveGangerWorktreesBaseRoot({
      gangerHome,
      worktreesRoot: input.worktreesRoot,
    }),
    settings: () => input.settingsPages.get().cleanup,
    listWorkspaces: async () => {
      const list = await workspaceRegistry.listAll();
      records.clear();
      for (const record of list) records.set(record.workspaceId, record);
      return Promise.all(list.map(storageWorkspace));
    },
    removeFolder: async (workspace) => {
      const record = records.get(workspace.workspaceId);
      if (!record || !workspace.folder) return;
      await deleteGangerWorktree({
        cwd: record.mainRepoRoot,
        worktreePath: workspace.folder,
        teardownCwds: [],
        gangerHome,
        worktreesBaseRoot: input.worktreesRoot,
        // The registry record alone is not proof: clean-up has already checked the folder is a
        // listed worktree inside the root, and git's own marker must agree as well.
        registryProven: false,
      });
    },
    listAgents: async () =>
      (await agentStorage.listAll()).map((record) => ({
        id: record.id,
        workspaceId: record.workspaceId ?? null,
        archivedAt: record.archivedAt ?? null,
        lastActivityAt: record.lastActivityAt ?? record.updatedAt,
      })),
    removeAgent: (agentId) => agentStorage.remove(agentId),
    logger: input.logger.child({ module: "storage" }),
  });
}
