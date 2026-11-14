import type { DaemonClient } from "@ganger/client/internal/daemon-client";
import type { PullRequestReadiness } from "@ganger/protocol/messages";
import type { ComposerAttachment } from "@/attachments/types";
import { dispatchComposerAgentMessage } from "@/composer/actions";
import { createMessageSubmissionWriter } from "@/composer/submission/writer";
import { selectAgentTurnPresentation, useSessionStore } from "@/stores/session-store";
import { archiveWorkspaceOptimistically } from "@/workspace/workspace-archive";

type ReviewClient = Pick<
  DaemonClient,
  | "checkoutCommit"
  | "checkoutMerge"
  | "archiveWorkspace"
  | "getPullRequestReadiness"
  | "checkoutPrCreate"
  | "sendAgentMessage"
  | "uploadFile"
>;

/** A step of a review action that failed, named so the screen can say what to do next. */
export class ReviewActionError extends Error {
  constructor(
    readonly step: "commit" | "merge" | "conflict" | "archive" | "pull-request",
    message: string,
  ) {
    super(message);
  }
}

export interface ApproveAndMergeInput {
  client: ReviewClient;
  serverId: string;
  workspaceId: string;
  /** The job's own worktree. */
  cwd: string;
  /** The job's title, used for the commit that takes in work the agent left uncommitted. */
  title: string;
  hasUncommittedChanges: boolean;
}

/**
 * Merges a job's branch into its project's base branch and removes the job's worktree. Work the
 * agent left uncommitted is committed first, so nothing the reviewer saw is lost with the
 * worktree.
 */
export async function approveAndMergeJob(input: ApproveAndMergeInput): Promise<void> {
  const { client } = input;
  if (input.hasUncommittedChanges) {
    const committed = await client.checkoutCommit(input.cwd, {
      message: input.title,
      addAll: true,
    });
    if (committed.error) throw new ReviewActionError("commit", committed.error.message);
  }
  const merged = await client.checkoutMerge(input.cwd, { strategy: "merge" });
  if (merged.error) {
    throw new ReviewActionError(
      merged.error.code === "MERGE_CONFLICT" ? "conflict" : "merge",
      merged.error.message,
    );
  }
  try {
    await archiveWorkspaceOptimistically({
      client,
      workspace: { serverId: input.serverId, workspaceId: input.workspaceId },
    });
  } catch (error) {
    throw new ReviewActionError("archive", error instanceof Error ? error.message : String(error));
  }
}

export type PullRequestResult =
  | { kind: "opened"; url: string | null }
  | { kind: "not-ready"; readiness: PullRequestReadiness };

/**
 * Opens a pull request for the job's branch through the user's own `gh`, after the host has
 * checked that gh is there, signed in, and allowed through the network list.
 */
export async function openJobPullRequest(input: {
  client: ReviewClient;
  cwd: string;
  title: string;
  body: string;
}): Promise<PullRequestResult> {
  const readiness = await input.client.getPullRequestReadiness(input.cwd);
  if (readiness.status !== "ready") return { kind: "not-ready", readiness };
  const created = await input.client.checkoutPrCreate(input.cwd, {
    title: input.title,
    body: input.body,
  });
  if (created.error) throw new ReviewActionError("pull-request", created.error.message);
  return { kind: "opened", url: created.url };
}

/** Sends the reviewer's line comments back to the job's agent as its next turn. */
export async function sendBackToJob(input: {
  client: ReviewClient;
  serverId: string;
  agentId: string;
  text: string;
  attachment: Extract<ComposerAttachment, { kind: "review" }>;
}): Promise<void> {
  const presentation = selectAgentTurnPresentation(
    useSessionStore.getState().sessions[input.serverId],
    input.agentId,
  );
  const turnId = presentation.turnId ?? undefined;
  await dispatchComposerAgentMessage({
    client: input.client,
    agentId: input.agentId,
    text: input.text,
    attachments: [input.attachment],
    encodeImages: async () => [],
    submission: createMessageSubmissionWriter(input.serverId),
    // A job still at work takes the comments as a steer rather than losing its turn.
    ...(turnId ? { activeTurnBehavior: "steer" as const, activeTurnId: turnId } : {}),
  });
}
