import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  readCheckpointTree,
  restoreFolderSnapshot,
  sameSnapshot,
  takeFolderSnapshot,
} from "./job-checkpoints.js";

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

describe("job checkpoints", () => {
  let repo: string;

  beforeEach(() => {
    repo = mkdtempSync(path.join(os.tmpdir(), "ganger-checkpoints-test-"));
    git(repo, "init", "-q", "-b", "main");
    writeFileSync(path.join(repo, ".gitignore"), "build/\n");
    writeFileSync(path.join(repo, "settings.js"), "export const reminders = [];\n");
    writeFileSync(path.join(repo, "old.js"), "old\n");
    git(repo, "add", "-A");
    git(repo, "commit", "-qm", "Start");
  });

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true });
  });

  it("goes back to a checkpoint: the commit, edits, new and deleted files", async () => {
    writeFileSync(path.join(repo, "settings.js"), "export const reminders = ['24h'];\n");
    git(repo, "add", "settings.js");
    const before = await takeFolderSnapshot({ cwd: repo, agentId: "a1", checkpointId: "c1" });

    writeFileSync(path.join(repo, "settings.js"), "export const reminders = ['24h', '2h'];\n");
    writeFileSync(path.join(repo, "page.js"), "page\n");
    rmSync(path.join(repo, "old.js"));
    git(repo, "add", "-A");
    git(repo, "commit", "-qm", "Settings page renders");
    writeFileSync(path.join(repo, "later.js"), "later\n");
    mkdirSync(path.join(repo, "build"));
    writeFileSync(path.join(repo, "build", "out.js"), "built\n");

    const tree = await readCheckpointTree({ cwd: repo, agentId: "a1", checkpointId: "c1" });
    expect(tree).toBe(before.tree);
    await restoreFolderSnapshot({ cwd: repo, head: before.head, tree });

    expect(git(repo, "rev-parse", "HEAD")).toBe(before.head);
    expect(readFileSync(path.join(repo, "settings.js"), "utf8")).toBe(
      "export const reminders = ['24h'];\n",
    );
    expect(existsSync(path.join(repo, "old.js"))).toBe(true);
    expect(existsSync(path.join(repo, "page.js"))).toBe(false);
    expect(existsSync(path.join(repo, "later.js"))).toBe(false);
    expect(existsSync(path.join(repo, "build", "out.js"))).toBe(true);
    expect(git(repo, "status", "--porcelain")).toBe("M settings.js");
  });

  it("leaves the index and files alone while taking a checkpoint", async () => {
    writeFileSync(path.join(repo, "new.js"), "new\n");
    const snapshot = await takeFolderSnapshot({ cwd: repo, agentId: "a1", checkpointId: "c1" });
    expect(git(repo, "status", "--porcelain")).toBe("?? new.js");
    const again = await takeFolderSnapshot({ cwd: repo, agentId: "a1", checkpointId: "c2" });
    expect(sameSnapshot(snapshot, again)).toBe(true);
    expect(git(repo, "for-each-ref", "--format=%(refname)", "refs/ganger")).toBe(
      "refs/ganger/checkpoints/a1/c1\nrefs/ganger/checkpoints/a1/c2",
    );
  });

  it("brings back a deleted file that was never committed", async () => {
    writeFileSync(path.join(repo, "draft.js"), "draft\n");
    const snapshot = await takeFolderSnapshot({ cwd: repo, agentId: "a1", checkpointId: "c1" });
    rmSync(path.join(repo, "draft.js"));
    await restoreFolderSnapshot({ cwd: repo, head: snapshot.head, tree: snapshot.tree });
    expect(readFileSync(path.join(repo, "draft.js"), "utf8")).toBe("draft\n");
    expect(git(repo, "status", "--porcelain")).toBe("?? draft.js");
  });
});
