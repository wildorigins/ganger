import { describe, expect, it } from "vitest";
import { checksPlacement } from "@/project-setup/checks-status";

describe("checksPlacement", () => {
  it("keeps a job out of Review until its checks pass", () => {
    expect(checksPlacement({ "ganger-checks": "running" })?.column).toBe("working");
    expect(checksPlacement({ "ganger-checks": "passed" })).toEqual({
      column: "review",
      status: { key: "project.checks.status.passed" },
      tone: "success",
    });
    expect(checksPlacement({ "ganger-checks": "failed", "ganger-checks-failed": "Tests" })).toEqual(
      {
        column: "needs-you",
        status: { key: "project.checks.status.failed", values: { check: "Tests" } },
        tone: "danger",
      },
    );
    expect(checksPlacement({})).toBeNull();
  });
});
