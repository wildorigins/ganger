import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { runGitCommand, type RunGitCommand } from "../../utils/run-git-command.js";
import {
  checkpointRef,
  restoreFolderSnapshot,
  takeFolderSnapshot,
} from "../jobs/job-checkpoints.js";
import type { ProjectIdentity } from "./shared-job-store.js";
import { isSafeRelativePath } from "./chunks.js";

const ObjectIdSchema = z.string().regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/);
const CheckpointNameSchema = z.string().regex(/^[A-Za-z0-9_-]{1,80}$/);

/** The commits a job's copy holds: its branch, where that began, and every checkpoint. */
export const GitCopySchema = z.object({
  /** Null when the job works on no branch at all. */
  branch: z.string().max(400).nullable(),
  head: ObjectIdSchema,
  /** The whole folder, saved or not, as one tree. */
  snapshot: ObjectIdSchema,
  tree: ObjectIdSchema,
  base: z.object({ branch: z.string().max(400), commit: ObjectIdSchema }).nullable(),
  checkpoints: z.record(CheckpointNameSchema, ObjectIdSchema),
});
export type GitCopy = z.infer<typeof GitCopySchema>;

const SNAPSHOT_ID = "share";
const HAVE_LIMIT = 5_000;
const LONG_TIMEOUT_MS = 10 * 60_000;
/** Names of settings files with secrets, which git leaves out on purpose. */
const ENV_FILES = [":(glob)**/.env", ":(glob)**/.env.*", ":(glob)**/.dev.vars"];
const NOT_IN = ["node_modules", ".venv", "vendor", "target", "dist"].map(
  (name) => `:(exclude,glob)**/${name}/**`,
);
const MAX_ENV_BYTES = 1024 * 1024;

export class JobCannotTravelError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "JobCannotTravelError";
  }
}

async function out(git: RunGitCommand, cwd: string, args: string[], input?: string) {
  return (await git(args, { cwd, ...(input === undefined ? {} : { input }) })).stdout.trim();
}

async function tryOut(git: RunGitCommand, cwd: string, args: string[]): Promise<string | null> {
  const result = await git(args, { cwd, acceptExitCodes: [0, 1, 2, 128] });
  return result.exitCode === 0 ? result.stdout.trim() || null : null;
}

/** The first commits of a project, which are the same in every clone of it. */
export async function readRootCommits(cwd: string, git = runGitCommand): Promise<string[]> {
  const roots = await tryOut(git, cwd, ["rev-list", "--max-parents=0", "HEAD"]);
  return roots ? roots.split("\n").toSorted() : [];
}

export async function readRemoteUrl(cwd: string, git = runGitCommand): Promise<string | null> {
  const url = await tryOut(git, cwd, ["remote", "get-url", "origin"]);
  // A password or token in the address is a sign-in, and those stay on their own PC.
  return url?.replace(/^(https?:\/\/)[^/@]*@/, "$1") ?? null;
}

export async function identifyProject(input: {
  root: string;
  name: string;
  key: string | null;
}): Promise<ProjectIdentity> {
  const home = path.relative(os.homedir(), input.root);
  const inside = home !== "" && !home.startsWith("..") && !path.isAbsolute(home);
  return {
    name: input.name,
    key: input.key,
    rootCommits: await readRootCommits(input.root),
    remoteUrl: await readRemoteUrl(input.root),
    homePath: inside ? home : null,
  };
}

/** Records the folder as it is now, and lists what a copy of the job is made of. */
export async function readGitCopy(input: {
  root: string;
  agentId: string;
  baseBranch: string | null;
  git?: RunGitCommand;
}): Promise<GitCopy> {
  const git = input.git ?? runGitCommand;
  const { root, agentId } = input;
  const last = await tryOut(git, root, [
    "rev-parse",
    "--verify",
    "--quiet",
    checkpointRef(agentId, SNAPSHOT_ID),
  ]);
  const taken = await takeFolderSnapshot({ cwd: root, agentId, checkpointId: SNAPSHOT_ID, git });
  const snapshot = last ? await keepUnchanged(git, root, agentId, last, taken) : taken;
  if (!snapshot.head) {
    throw new JobCannotTravelError(
      "This project has no commits yet. Commit once, then move the job.",
    );
  }
  const prefix = `${checkpointRef(agentId, "")}`;
  const listed = await out(git, root, [
    "for-each-ref",
    "--format=%(objectname) %(refname)",
    prefix.replace(/\/$/, ""),
  ]);
  const checkpoints: Record<string, string> = {};
  for (const line of listed.split("\n").filter(Boolean)) {
    const [commit, ref] = line.split(" ") as [string, string];
    const id = ref.slice(prefix.length);
    if (id !== SNAPSHOT_ID && id !== "base") checkpoints[id] = commit;
  }
  return {
    branch: await tryOut(git, root, ["symbolic-ref", "--quiet", "--short", "HEAD"]),
    head: snapshot.head,
    snapshot: snapshot.commit,
    tree: snapshot.tree,
    base: await readBase(git, root, input.baseBranch),
    checkpoints,
  };
}

/** A commit differs by its time alone, so an unchanged folder keeps the one that was already sent. */
async function keepUnchanged<T extends { commit: string; tree: string; head: string | null }>(
  git: RunGitCommand,
  cwd: string,
  agentId: string,
  last: string,
  taken: T,
): Promise<T> {
  const was = await tryOut(git, cwd, ["show", "-s", "--format=%T %P", last]);
  if (was !== `${taken.tree} ${taken.head}`) return taken;
  await out(git, cwd, ["update-ref", checkpointRef(agentId, SNAPSHOT_ID), last]);
  return { ...taken, commit: last };
}

async function readBase(git: RunGitCommand, cwd: string, branch: string | null) {
  if (!branch) return null;
  const name = branch.replace(/^refs\/(heads|remotes)\//, "");
  const commit = await tryOut(git, cwd, ["rev-parse", "--verify", "--quiet", `${branch}^{commit}`]);
  return commit ? { branch: name.replace(/^origin\//, ""), commit } : null;
}

/** Recent commits here, so another PC only sends what this one lacks. */
export async function listHaves(repo: string, git = runGitCommand): Promise<string[]> {
  const listed = await tryOut(git, repo, ["rev-list", "--all", "-n", String(HAVE_LIMIT)]);
  return listed ? listed.split("\n") : [];
}

/** False when the other PC already has every commit, so there is nothing to pack. */
export async function writeBundle(input: {
  root: string;
  agentId: string;
  copy: GitCopy;
  haves: readonly string[];
  file: string;
  git?: RunGitCommand;
}): Promise<boolean> {
  const git = input.git ?? runGitCommand;
  const { root, copy } = input;
  if (copy.base) {
    await out(git, root, ["update-ref", checkpointRef(input.agentId, "base"), copy.base.commit]);
  }
  const wanted = [
    checkpointRef(input.agentId, SNAPSHOT_ID),
    ...(copy.base ? [checkpointRef(input.agentId, "base")] : []),
    ...Object.keys(copy.checkpoints).map((id) => checkpointRef(input.agentId, id)),
  ];
  const checked = await out(
    git,
    root,
    ["cat-file", "--batch-check=%(objecttype) %(objectname)"],
    `${input.haves.filter((sha) => ObjectIdSchema.safeParse(sha).success).join("\n")}\n`,
  );
  const shared = checked
    .split("\n")
    .filter((line) => line.startsWith("commit "))
    .map((line) => `^${line.slice("commit ".length)}`);
  const revisions = `${[...wanted, ...shared].join("\n")}\n`;
  if (!(await out(git, root, ["rev-list", "-n", "1", "--stdin"], revisions))) return false;
  await fs.mkdir(path.dirname(input.file), { recursive: true });
  await git(["bundle", "create", "--quiet", input.file, "--stdin"], {
    cwd: root,
    input: revisions,
    timeout: LONG_TIMEOUT_MS,
  });
  return true;
}

/** Takes the commits in, and only names them once every one of them is really here. */
export async function readBundle(input: {
  repo: string;
  agentId: string;
  copy: GitCopy;
  file: string | null;
  git?: RunGitCommand;
}): Promise<void> {
  const git = input.git ?? runGitCommand;
  const { repo, copy } = input;
  if (input.file) {
    await git(["bundle", "unbundle", input.file], { cwd: repo, timeout: LONG_TIMEOUT_MS });
  }
  const refs: Record<string, string> = {
    ...copy.checkpoints,
    [SNAPSHOT_ID]: copy.snapshot,
    ...(copy.base ? { base: copy.base.commit } : {}),
  };
  await git(["rev-list", "--objects", "--quiet", "--stdin"], {
    cwd: repo,
    input: `${[...Object.values(refs), copy.head].join("\n")}\n--not\n--all\n`,
    timeout: LONG_TIMEOUT_MS,
  });
  const updates = Object.entries(refs).map(
    ([id, commit]) => `update ${checkpointRef(input.agentId, id)} ${commit}\n`,
  );
  await out(git, repo, ["update-ref", "--stdin"], updates.join(""));
}

/** Puts the job's files in `root` as they were on the other PC, then reads them back to check. */
export async function restoreGitCopy(input: {
  repo: string;
  root: string;
  agentId: string;
  copy: GitCopy;
  /** Set when this PC still has the job's folder from before it left. */
  reuse: boolean;
  git?: RunGitCommand;
}): Promise<void> {
  const git = input.git ?? runGitCommand;
  const { repo, root, copy } = input;
  if (input.reuse) {
    await git(["checkout", "--quiet", "--detach"], { cwd: root });
  } else {
    await fs.mkdir(path.dirname(root), { recursive: true });
    await git(["worktree", "add", "--quiet", "--detach", root, copy.head], {
      cwd: repo,
      timeout: LONG_TIMEOUT_MS,
    });
  }
  await restoreFolderSnapshot({ cwd: root, head: copy.head, tree: copy.tree, git });
  await checkGitCopy({ root, agentId: input.agentId, copy, git });
}

export async function checkGitCopy(input: {
  root: string;
  agentId: string;
  copy: GitCopy;
  git?: RunGitCommand;
}): Promise<void> {
  const git = input.git ?? runGitCommand;
  const now = await takeFolderSnapshot({
    cwd: input.root,
    agentId: input.agentId,
    checkpointId: "check",
    git,
  });
  await out(git, input.root, ["update-ref", "-d", checkpointRef(input.agentId, "check")]);
  if (now.head !== input.copy.head || now.tree !== input.copy.tree) {
    throw new Error("The files on the other PC don't match the job's.");
  }
}

/**
 * Puts the restored folder on the job's branch. A branch of that name that is open elsewhere, or
 * that has commits the job doesn't, is somebody's work, so the job gets a name beside it.
 */
export async function attachBranch(input: {
  root: string;
  branch: string | null;
  head: string;
  git?: RunGitCommand;
}): Promise<string | null> {
  const git = input.git ?? runGitCommand;
  const { root, head } = input;
  // Already done, by an earlier try that stopped after this.
  const current = await tryOut(git, root, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
  if (current) return current;
  if (!input.branch) return null;
  await out(git, root, ["check-ref-format", "--branch", input.branch]);
  const open = new Set(
    (await out(git, root, ["worktree", "list", "--porcelain"]))
      .split("\n")
      .filter((line) => line.startsWith("branch refs/heads/"))
      .map((line) => line.slice("branch refs/heads/".length)),
  );
  for (let copy = 1; ; copy += 1) {
    const name = copy === 1 ? input.branch : `${input.branch}-${copy}`;
    if (open.has(name)) continue;
    const ref = `refs/heads/${name}`;
    const at = await tryOut(git, root, ["rev-parse", "--verify", "--quiet", ref]);
    if (at && at !== head) {
      const behind = await git(["merge-base", "--is-ancestor", at, head], {
        cwd: root,
        acceptExitCodes: [0, 1],
      });
      if (behind.exitCode !== 0) continue;
    }
    await out(git, root, ["update-ref", ref, head]);
    await out(git, root, ["symbolic-ref", "HEAD", ref]);
    return name;
  }
}

/** Settings files with secrets that git ignores, relative to the job's folder. */
export async function listEnvFiles(root: string, git = runGitCommand): Promise<string[]> {
  const args = ["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--"];
  const listed = await git([...args, ...ENV_FILES, ...NOT_IN], { cwd: root });
  const names: string[] = [];
  for (const name of listed.stdout.split("\0").filter(Boolean)) {
    if (!isSafeRelativePath(name)) continue;
    const info = await fs.lstat(path.join(root, name)).catch(() => null);
    if (info?.isFile() && info.size <= MAX_ENV_BYTES) names.push(name);
  }
  return names;
}
