import type { WorkspaceDescriptor } from "@/stores/session-store";

/** A job can merge when it has its own worktree with commits its base does not have yet. */
export function canMergeJob(
  workspace: Pick<WorkspaceDescriptor, "workspaceKind" | "gitRuntime"> | null,
): boolean {
  if (workspace?.workspaceKind !== "worktree") return false;
  return (workspace.gitRuntime?.aheadBehind?.ahead ?? 0) > 0;
}
