import { describe, expect, it } from "vitest";
import { canMergeJob } from "@/board/merge";

describe("canMergeJob", () => {
  it("needs a worktree with commits ahead of its base", () => {
    const ahead = (count: number) => ({ aheadBehind: { ahead: count, behind: 0 } });
    expect(canMergeJob({ workspaceKind: "worktree", gitRuntime: ahead(2) })).toBe(true);
    expect(canMergeJob({ workspaceKind: "worktree", gitRuntime: ahead(0) })).toBe(false);
    expect(canMergeJob({ workspaceKind: "worktree", gitRuntime: null })).toBe(false);
    expect(canMergeJob({ workspaceKind: "local_checkout", gitRuntime: ahead(3) })).toBe(false);
    expect(canMergeJob(null)).toBe(false);
  });
});
