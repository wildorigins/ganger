import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { runGitCommand, type RunGitCommand } from "../../utils/run-git-command.js";

/** The folder's whole state at one moment: the commit it was on and every file, tracked or new. */
export interface FolderSnapshot {
  head: string | null;
  tree: string;
  /** A commit holding the tree, kept under a ref so git never collects it. */
  commit: string;
}

const CHECKPOINT_REF_ROOT = "refs/ganger/checkpoints";
const AUTHOR_ENV = {
  GIT_AUTHOR_NAME: "Ganger",
  GIT_AUTHOR_EMAIL: "checkpoints@ganger.invalid",
  GIT_COMMITTER_NAME: "Ganger",
  GIT_COMMITTER_EMAIL: "checkpoints@ganger.invalid",
};

export function checkpointRef(agentId: string, checkpointId: string): string {
  return `${CHECKPOINT_REF_ROOT}/${agentId}/${checkpointId}`;
}

async function readHead(cwd: string, git: RunGitCommand): Promise<string | null> {
  const result = await git(["rev-parse", "--verify", "--quiet", "HEAD"], {
    cwd,
    acceptExitCodes: [0, 1],
  });
  const head = result.stdout.trim();
  return result.exitCode === 0 && head ? head : null;
}

/**
 * Runs git with a throwaway index, so taking or restoring a checkpoint never touches what the
 * agent or the user has staged.
 */
async function withScratchIndex<T>(
  cwd: string,
  git: RunGitCommand,
  run: (env: Record<string, string>) => Promise<T>,
): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ganger-checkpoint-"));
  const indexFile = path.join(dir, "index");
  try {
    const realIndex = (
      await git(["rev-parse", "--path-format=absolute", "--git-path", "index"], { cwd })
    ).stdout.trim();
    // Starting from the real index lets git reuse its file stat cache instead of hashing
    // every file again.
    await fs.copyFile(realIndex, indexFile).catch(() => undefined);
    return await run({ GIT_INDEX_FILE: indexFile });
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

export async function takeFolderSnapshot(input: {
  cwd: string;
  agentId: string;
  checkpointId: string;
  git?: RunGitCommand;
}): Promise<FolderSnapshot> {
  const git = input.git ?? runGitCommand;
  const { cwd } = input;
  const head = await readHead(cwd, git);
  const tree = await withScratchIndex(cwd, git, async (envOverlay) => {
    await git(["add", "-A", "--", "."], { cwd, envOverlay });
    return (await git(["write-tree"], { cwd, envOverlay })).stdout.trim();
  });
  const commit = (
    await git(["commit-tree", tree, ...(head ? ["-p", head] : []), "-m", "Ganger checkpoint"], {
      cwd,
      envOverlay: AUTHOR_ENV,
    })
  ).stdout.trim();
  await git(["update-ref", checkpointRef(input.agentId, input.checkpointId), commit], { cwd });
  return { head, tree, commit };
}

/** Whether the folder still looks exactly like a snapshot, so a new checkpoint would add nothing. */
export function sameSnapshot(a: FolderSnapshot, b: Pick<FolderSnapshot, "head" | "tree">) {
  return a.head === b.head && a.tree === b.tree;
}

export async function readCheckpointTree(input: {
  cwd: string;
  agentId: string;
  checkpointId: string;
  git?: RunGitCommand;
}): Promise<string> {
  const git = input.git ?? runGitCommand;
  const ref = checkpointRef(input.agentId, input.checkpointId);
  return (await git(["rev-parse", `${ref}^{tree}`], { cwd: input.cwd })).stdout.trim();
}

/**
 * Puts the folder back exactly as a snapshot found it: the branch on the same commit, every file
 * as it was, files made since then gone. Ignored files (build output, node_modules) stay.
 */
export async function restoreFolderSnapshot(input: {
  cwd: string;
  head: string | null;
  tree: string;
  git?: RunGitCommand;
}): Promise<void> {
  const git = input.git ?? runGitCommand;
  const { cwd, head, tree } = input;
  if (head) {
    await git(["reset", "--hard", "--quiet", head], { cwd });
  }
  await git(["clean", "-fdq"], { cwd });
  await withScratchIndex(cwd, git, async (envOverlay) => {
    await git(["read-tree", tree], { cwd, envOverlay });
    await git(["checkout-index", "-a", "-f"], { cwd, envOverlay });
  });
  if (!head) return;
  // Files the commit has that the snapshot did not (deleted then) are deleted again.
  const deleted = (
    await git(["diff-tree", "-r", "-z", "--name-only", "--diff-filter=D", head, tree], { cwd })
  ).stdout
    .split("\0")
    .filter(Boolean);
  for (const file of deleted) {
    await fs.rm(path.join(cwd, file), { force: true });
  }
}

export function newCheckpointId(): string {
  return `${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;
}

/** The subject line of a commit. */
export async function readCommitSubject(input: {
  cwd: string;
  head: string;
  git?: RunGitCommand;
}): Promise<string | null> {
  const git = input.git ?? runGitCommand;
  const result = await git(["log", "-1", "--format=%s", input.head], {
    cwd: input.cwd,
    acceptExitCodes: [0, 128],
  });
  const subject = result.stdout.trim();
  return subject || null;
}
