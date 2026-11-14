import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { baseCandidates, isJobMerged, parseNumstat, readJobChanges } from "./job-git.js";

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
  }).trim();
}

describe("parseNumstat", () => {
  test("adds up lines and lists files, counting binary files with no lines", () => {
    expect(parseNumstat("40\t9\tsrc/a.ts\n-\t-\tlogo.png\n3\t0\tsrc/{old => new}.ts\n")).toEqual({
      added: 43,
      removed: 9,
      files: ["src/a.ts", "logo.png", "src/new.ts"],
    });
  });
});

describe("baseCandidates", () => {
  test("tries the base as given, by its short name and as last fetched", () => {
    expect(baseCandidates("refs/remotes/upstream/main")).toEqual([
      "refs/remotes/upstream/main",
      "main",
      "origin/main",
    ]);
  });
});

describe("job changes and merges in a real repository", () => {
  let repo: string;
  let worktree: string;

  beforeEach(() => {
    repo = mkdtempSync(path.join(tmpdir(), "job-git-"));
    git(repo, "init", "-q", "-b", "main");
    writeFileSync(path.join(repo, "a.txt"), "one\ntwo\n");
    git(repo, "add", ".");
    git(repo, "commit", "-q", "-m", "base");
    worktree = path.join(repo, "..", `${path.basename(repo)}-job`);
    git(repo, "worktree", "add", "-q", "-b", "job", worktree);
  });

  afterEach(() => {
    rmSync(worktree, { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
  });

  test("counts committed and uncommitted work against the base", async () => {
    writeFileSync(path.join(worktree, "a.txt"), "one\nTWO\nthree\n");
    git(worktree, "commit", "-qam", "change");
    writeFileSync(path.join(worktree, "new.txt"), "fresh\n");
    const changes = await readJobChanges({ cwd: worktree, baseBranch: "main" });
    expect(changes).toMatchObject({ added: 2, removed: 1, files: ["a.txt", "new.txt"] });
    expect(changes?.repoRoot).toBe(repo);
    expect(changes?.baseRef).toBe(git(repo, "rev-parse", "main"));
  });

  test("tells merged work from work that was left out", async () => {
    writeFileSync(path.join(worktree, "a.txt"), "one\nTWO\n");
    git(worktree, "commit", "-qam", "change");
    const changes = (await readJobChanges({ cwd: worktree, baseBranch: "main" }))!;
    const input = {
      repoRoot: repo,
      headSha: changes.headSha!,
      baseRef: changes.baseRef,
      baseBranch: "main",
      files: changes.files,
    };
    expect(await isJobMerged(input)).toBe(false);
    git(repo, "merge", "-q", "--no-edit", "job");
    expect(await isJobMerged(input)).toBe(true);
  });

  test("counts a squash merge as merged", async () => {
    writeFileSync(path.join(worktree, "a.txt"), "one\nTWO\n");
    git(worktree, "commit", "-qam", "first");
    writeFileSync(path.join(worktree, "a.txt"), "one\nTWO\nthree\n");
    git(worktree, "commit", "-qam", "second");
    const changes = (await readJobChanges({ cwd: worktree, baseBranch: "main" }))!;
    git(repo, "merge", "-q", "--squash", "job");
    git(repo, "commit", "-qm", "squashed");
    expect(
      await isJobMerged({
        repoRoot: repo,
        headSha: changes.headSha!,
        baseRef: changes.baseRef,
        baseBranch: "main",
        files: changes.files,
      }),
    ).toBe(true);
  });

  test("a job with no commits of its own was not merged", async () => {
    const changes = (await readJobChanges({ cwd: worktree, baseBranch: "main" }))!;
    expect(
      await isJobMerged({
        repoRoot: repo,
        headSha: changes.headSha!,
        baseRef: changes.baseRef,
        baseBranch: "main",
        files: [],
      }),
    ).toBe(false);
  });
});
