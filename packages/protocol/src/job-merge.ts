/** A step of a review action that failed, named so the caller can say what to do next. */
export class ReviewActionError extends Error {
  constructor(
    readonly step: "commit" | "merge" | "conflict" | "archive" | "pull-request",
    message: string,
  ) {
    super(message);
  }
}

interface GitStepResult {
  error: { code: string; message: string } | null;
}

export interface JobMergeClient {
  checkoutCommit(cwd: string, input: { message: string; addAll: boolean }): Promise<GitStepResult>;
  checkoutMerge(cwd: string, input: { strategy: "merge" }): Promise<GitStepResult>;
}

/**
 * Merges a job's branch into its project's base branch. Work the agent left uncommitted is
 * committed first under the job's title, so nothing the reviewer saw is lost with the worktree.
 */
export async function mergeJobBranch(
  client: JobMergeClient,
  input: { cwd: string; title: string; hasUncommittedChanges: boolean },
): Promise<void> {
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
}
