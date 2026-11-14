import { runGitCommand } from "../../utils/run-git-command.js";

export interface JobChangeSnapshot {
  added: number;
  removed: number;
  files: string[];
  headSha: string | null;
  /** The commit the job branched from, so a later merge check has something to compare. */
  baseRef: string | null;
  repoRoot: string | null;
}

async function git(cwd: string, args: string[]): Promise<string | null> {
  try {
    const result = await runGitCommand(args, { cwd, timeout: 20_000, acceptExitCodes: [0] });
    return result.stdout.trim();
  } catch {
    return null;
  }
}

/** Sums `git diff --numstat`, counting binary files as changed with no lines. */
export function parseNumstat(output: string): { added: number; removed: number; files: string[] } {
  let added = 0;
  let removed = 0;
  const files: string[] = [];
  for (const line of output.split("\n")) {
    const match = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(line.trim());
    if (!match) continue;
    added += match[1] === "-" ? 0 : Number(match[1]);
    removed += match[2] === "-" ? 0 : Number(match[2]);
    files.push(match[3]!.replace(/\{[^}]* => ([^}]*)\}/, "$1").replace(/^.* => /, ""));
  }
  return { added, removed, files };
}

/**
 * What the job has changed so far against the point it branched from, committed or not. With no
 * base branch, it is the uncommitted work in the folder.
 */
export async function readJobChanges(input: {
  cwd: string;
  baseBranch: string | null;
}): Promise<JobChangeSnapshot | null> {
  const top = await git(input.cwd, ["rev-parse", "--show-toplevel"]);
  if (!top) return null;
  const commonDir = await git(input.cwd, [
    "rev-parse",
    "--path-format=absolute",
    "--git-common-dir",
  ]);
  const repoRoot = commonDir ? commonDir.replace(/\/\.git\/?$/, "") : top;
  const headSha = await git(input.cwd, ["rev-parse", "HEAD"]);
  const base = input.baseBranch
    ? await git(input.cwd, ["merge-base", "HEAD", input.baseBranch])
    : headSha;
  const numstat = await git(input.cwd, ["diff", "--numstat", base ?? "HEAD"]);
  const untracked = await git(input.cwd, ["ls-files", "--others", "--exclude-standard"]);
  const parsed = parseNumstat(numstat ?? "");
  const newFiles = (untracked ?? "").split("\n").filter(Boolean);
  return {
    added: parsed.added,
    removed: parsed.removed,
    files: [...parsed.files, ...newFiles],
    headSha,
    baseRef: input.baseBranch ? base : null,
    repoRoot,
  };
}

async function exitsCleanly(cwd: string, args: string[]): Promise<boolean> {
  try {
    const result = await runGitCommand(args, { cwd, timeout: 20_000, acceptExitCodes: [0, 1] });
    return result.exitCode === 0;
  } catch {
    return false;
  }
}

/** The base as it is here and as last fetched, since a merge on the forge lands in the latter. */
export function baseCandidates(baseBranch: string): string[] {
  const short = baseBranch.replace(/^refs\/(heads|remotes\/[^/]+)\//, "");
  return [...new Set([baseBranch, short, `origin/${short}`])];
}

/**
 * True when the job's work is in its base branch, however it got there: merged, rebased or
 * squashed. A squash leaves no shared commit, so it also counts when every file the job changed
 * reads the same in the base as in the job. False when the job made no commits of its own.
 */
export async function isJobMerged(input: {
  repoRoot: string;
  headSha: string;
  baseRef: string | null;
  baseBranch: string;
  files: readonly string[];
}): Promise<boolean> {
  if (input.headSha === input.baseRef) return false;
  for (const base of baseCandidates(input.baseBranch)) {
    const exists = await exitsCleanly(input.repoRoot, ["rev-parse", "--verify", "--quiet", base]);
    if (!exists) continue;
    if (await exitsCleanly(input.repoRoot, ["merge-base", "--is-ancestor", input.headSha, base])) {
      return true;
    }
    if (
      input.files.length > 0 &&
      (await exitsCleanly(input.repoRoot, [
        "diff",
        "--quiet",
        base,
        input.headSha,
        "--",
        ...input.files,
      ]))
    ) {
      return true;
    }
  }
  return false;
}
