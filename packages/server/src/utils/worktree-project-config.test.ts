import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { readWorkspaceGangerConfig, runWorktreeSetupCommands } from "./worktree.js";

function git(cwd: string, ...args: string[]): void {
  execFileSync("git", args, {
    cwd,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
  });
}

describe("a job worktree reads Project setup from the project folder", () => {
  let repo: string;
  let worktree: string;

  beforeEach(() => {
    repo = realpathSync(mkdtempSync(path.join(tmpdir(), "project-config-")));
    git(repo, "init", "-q", "-b", "main");
    writeFileSync(
      path.join(repo, "ganger.json"),
      JSON.stringify({ scripts: { old: { type: "service", command: "old" } } }),
    );
    git(repo, "add", ".");
    git(repo, "commit", "-q", "-m", "base");
    worktree = `${repo}-job`;
    git(repo, "worktree", "add", "-q", "-b", "job", worktree);
    // Saved by Project setup after the worktree was cut, and not committed.
    writeFileSync(
      path.join(repo, "ganger.json"),
      JSON.stringify({
        worktree: { setup: ["echo ready > setup-ran.txt"] },
        scripts: { app: { type: "service", command: "npm run dev -- --port $PORT" } },
        jobs: { previewScript: "app", checks: [{ name: "Tests", command: "npm test" }] },
      }),
    );
  });

  afterEach(() => {
    rmSync(worktree, { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
  });

  test("scripts and job settings from the project folder are laid over the worktree's", async () => {
    const result = await readWorkspaceGangerConfig(worktree);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(Object.keys(result.config?.scripts ?? {}).sort()).toEqual(["app", "old"]);
    expect(result.config?.jobs?.previewScript).toBe("app");
  });

  test("the setup script comes from the project folder", async () => {
    const results = await runWorktreeSetupCommands({ worktreePath: worktree, branchName: "job" });
    expect(results.map((result) => result.command)).toEqual(["echo ready > setup-ran.txt"]);
    expect(results[0]?.exitCode).toBe(0);
  });
});
