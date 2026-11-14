import { isGitHubHost, parseGitRemoteLocation } from "@ganger/protocol/git-remote";
import type { PullRequestReadiness } from "@ganger/protocol/messages";
import { runGitCommand } from "../../utils/run-git-command.js";

const GITHUB_API_HOST = "api.github.com";

/** Where `origin` pushes, which is where a pull request's branch goes. */
export async function readOriginUrl(cwd: string): Promise<string | null> {
  try {
    const { stdout } = await runGitCommand(["remote", "get-url", "--push", "origin"], { cwd });
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

/**
 * Whether the user's own `gh` can open a pull request for a checkout. Ganger opens pull requests
 * only as the user's own traffic, so the forge host has to be on the network list, the CLI has to
 * be installed and the user signed in to it; each missing step gets its own answer, so the app can
 * say exactly what to do.
 */
export interface PullRequestReadinessDeps {
  /** The fetch address of the remote a pull request pushes to, or null without one. */
  remoteUrl: (cwd: string) => Promise<string | null>;
  /** Whether the network list lets this host through; null when there is no list to check. */
  isHostAllowed: (host: string) => Promise<boolean | null>;
  findExecutable: (name: string) => Promise<string | null>;
  isSignedIn: (cli: string, host: string) => Promise<boolean>;
}

export async function checkPullRequestReadiness(
  cwd: string,
  deps: PullRequestReadinessDeps,
): Promise<PullRequestReadiness> {
  const remoteUrl = await deps.remoteUrl(cwd);
  const location = remoteUrl ? parseGitRemoteLocation(remoteUrl) : null;
  if (!location) return { status: "no_remote", host: null };
  const host = location.host;
  if ((await deps.isHostAllowed(host)) === false) return { status: "host_blocked", host };
  if (!isGitHubHost(host)) return { status: "ready", host };
  // gh opens the pull request through GitHub's API host, not the one git pushes to.
  if (host === "github.com" && (await deps.isHostAllowed(GITHUB_API_HOST)) === false) {
    return { status: "host_blocked", host: GITHUB_API_HOST };
  }
  if (!(await deps.findExecutable("gh"))) return { status: "cli_missing", host };
  if (!(await deps.isSignedIn("gh", host))) return { status: "signed_out", host };
  return { status: "ready", host };
}
