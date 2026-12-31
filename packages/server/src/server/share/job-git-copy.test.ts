import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { takeFolderSnapshot, readCheckpointTree } from "../jobs/job-checkpoints.js";
import {
  attachBranch,
  checkGitCopy,
  listEnvFiles,
  listHaves,
  readBundle,
  readGitCopy,
  readRootCommits,
  restoreGitCopy,
  writeBundle,
} from "./job-git-copy.js";

const AGENT = "a1";
let dir = "";
let desk = "";
let lap = "";

function git(cwd: string, ...args: string[]): string {
  const identity = ["-c", "user.name=Test", "-c", "user.email=test@example.com"];
  return execFileSync("git", [...identity, ...args], { cwd, encoding: "utf8" }).trim();
}
const read = (...parts: string[]) => readFileSync(path.join(...parts), "utf8");

beforeEach(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), "ganger-git-copy-"));
  desk = path.join(dir, "desk/shop-job");
  lap = path.join(dir, "lap/code/shop");
  const main = path.join(dir, "desk/shop");
  git(dir, "init", "-q", "-b", "main", main);
  writeFileSync(path.join(main, "cart.js"), "one\n");
  writeFileSync(path.join(main, "old.js"), "old\n");
  writeFileSync(path.join(main, ".gitignore"), ".env*\nnode_modules\n");
  git(main, "add", "-A");
  git(main, "commit", "-qm", "Start");
  git(dir, "clone", "-q", main, lap);
  git(main, "worktree", "add", "-q", "-b", "job/cart", desk);
  await takeFolderSnapshot({ cwd: desk, agentId: AGENT, checkpointId: "c1" });
  writeFileSync(path.join(desk, "cart.js"), "two\n");
  git(desk, "commit", "-qam", "Two");
  writeFileSync(path.join(desk, "cart.js"), "three, not saved\n");
  writeFileSync(path.join(desk, "new.js"), "new\n");
  writeFileSync(path.join(desk, ".env"), "KEY=1\n");
  unlinkSync(path.join(desk, "old.js"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function send(from: string, to: string) {
  const copy = await readGitCopy({ root: from, agentId: AGENT, baseBranch: "main" });
  const file = path.join(dir, "repo.bundle");
  const packed = await writeBundle({
    root: from,
    agentId: AGENT,
    copy,
    haves: await listHaves(to),
    file,
  });
  await readBundle({ repo: to, agentId: AGENT, copy, file: packed ? file : null });
  return { copy, packed };
}

it("takes the branch, unsaved and new files and checkpoints to another clone and back", async () => {
  const { copy } = await send(desk, lap);
  expect(copy).toMatchObject({ branch: "job/cart", base: { branch: "main" } });
  const root = path.join(dir, "lap/worktrees/cart");
  await restoreGitCopy({ repo: lap, root, agentId: AGENT, copy, reuse: false });
  expect(await attachBranch({ root, branch: copy.branch, head: copy.head })).toBe("job/cart");
  expect(read(root, "cart.js")).toBe("three, not saved\n");
  expect(read(root, "new.js")).toBe("new\n");
  expect(existsSync(path.join(root, "old.js"))).toBe(false);
  expect(
    git(root, "status", "--short")
      .split("\n")
      .map((line) => line.trim()),
  ).toEqual(["M cart.js", "D old.js", "?? new.js"]);
  const before = await readCheckpointTree({ cwd: desk, agentId: AGENT, checkpointId: "c1" });
  expect(await readCheckpointTree({ cwd: lap, agentId: AGENT, checkpointId: "c1" })).toBe(before);
  expect(await listEnvFiles(desk)).toEqual([".env"]);
  expect(await readRootCommits(root)).toEqual(await readRootCommits(desk));

  // Nothing new: no commits need to travel a second time, however much later it is.
  await new Promise((resolve) => setTimeout(resolve, 1_100));
  expect((await send(desk, lap)).packed).toBe(false);

  // Home again, into the folder it left, which kept what git ignores.
  writeFileSync(path.join(root, "cart.js"), "four\n");
  const back = await send(root, desk);
  await restoreGitCopy({ repo: desk, root: desk, agentId: AGENT, copy: back.copy, reuse: true });
  expect(await attachBranch({ root: desk, branch: "job/cart", head: back.copy.head })).toBe(
    "job/cart",
  );
  expect(read(desk, "cart.js")).toBe("four\n");
  expect(read(desk, ".env")).toBe("KEY=1\n");
});

it("leaves a branch of the same name alone when it has work of its own", async () => {
  git(lap, "checkout", "-q", "-b", "job/cart");
  const { copy } = await send(desk, lap);
  const root = path.join(dir, "lap/worktrees/cart");
  await restoreGitCopy({ repo: lap, root, agentId: AGENT, copy, reuse: false });
  expect(await attachBranch({ root, branch: copy.branch, head: copy.head })).toBe("job/cart-2");
});

it("notices when the files are not the ones that were sent", async () => {
  const { copy } = await send(desk, lap);
  const root = path.join(dir, "lap/worktrees/cart");
  await restoreGitCopy({ repo: lap, root, agentId: AGENT, copy, reuse: false });
  writeFileSync(path.join(root, "cart.js"), "something else\n");
  await expect(checkGitCopy({ root, agentId: AGENT, copy })).rejects.toThrow("don't match");
});

it("does not name commits that did not all arrive", async () => {
  const copy = await readGitCopy({ root: desk, agentId: AGENT, baseBranch: "main" });
  await expect(readBundle({ repo: lap, agentId: AGENT, copy, file: null })).rejects.toThrow();
  expect(git(lap, "for-each-ref", "refs/ganger")).toBe("");
});
