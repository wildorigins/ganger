import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  checkPullRequestReadiness,
  readOriginUrl,
  type PullRequestReadinessDeps,
} from "./pull-request-readiness.js";

function deps(overrides: Partial<PullRequestReadinessDeps> = {}): PullRequestReadinessDeps {
  return {
    remoteUrl: async () => "git@github.com:wildorigins/storefront.git",
    isHostAllowed: async () => true,
    findExecutable: async (name) => `/usr/bin/${name}`,
    isSignedIn: async () => true,
    ...overrides,
  };
}

describe("checkPullRequestReadiness", () => {
  it("is ready when the host is allowed and gh is installed and signed in", async () => {
    expect(await checkPullRequestReadiness("/repo", deps())).toEqual({
      status: "ready",
      host: "github.com",
    });
  });

  it("needs a remote to push to", async () => {
    expect(await checkPullRequestReadiness("/repo", deps({ remoteUrl: async () => null }))).toEqual(
      { status: "no_remote", host: null },
    );
  });

  it("stops at the network list before running gh", async () => {
    const asked: string[] = [];
    const readiness = await checkPullRequestReadiness(
      "/repo",
      deps({
        isHostAllowed: async (host) => {
          asked.push(host);
          return false;
        },
        findExecutable: async () => {
          throw new Error("gh should not run");
        },
      }),
    );
    expect(readiness).toEqual({ status: "host_blocked", host: "github.com" });
    expect(asked).toEqual(["github.com"]);
  });

  it("needs GitHub's API host too, which gh talks to", async () => {
    expect(
      await checkPullRequestReadiness(
        "/repo",
        deps({ isHostAllowed: async (host) => host !== "api.github.com" }),
      ),
    ).toEqual({ status: "host_blocked", host: "api.github.com" });
  });

  it("carries on when there is no network list to check", async () => {
    expect(
      (await checkPullRequestReadiness("/repo", deps({ isHostAllowed: async () => null }))).status,
    ).toBe("ready");
  });

  it("says when gh is missing or signed out", async () => {
    expect(
      (await checkPullRequestReadiness("/repo", deps({ findExecutable: async () => null }))).status,
    ).toBe("cli_missing");
    expect(
      (await checkPullRequestReadiness("/repo", deps({ isSignedIn: async () => false }))).status,
    ).toBe("signed_out");
  });

  it("leaves other forges to their own pull request flow", async () => {
    expect(
      await checkPullRequestReadiness(
        "/repo",
        deps({
          remoteUrl: async () => "https://gitlab.com/wild/storefront.git",
          findExecutable: async () => null,
        }),
      ),
    ).toEqual({ status: "ready", host: "gitlab.com" });
  });
});

describe("readOriginUrl", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it("reads origin's push address, and null when there is none", async () => {
    const repo = mkdtempSync(path.join(tmpdir(), "ganger-readiness-"));
    dirs.push(repo);
    execFileSync("git", ["init", "-q"], { cwd: repo });
    expect(await readOriginUrl(repo)).toBeNull();
    execFileSync("git", ["remote", "add", "origin", "https://github.com/wild/storefront.git"], {
      cwd: repo,
    });
    expect(await readOriginUrl(repo)).toBe("https://github.com/wild/storefront.git");
  });
});
