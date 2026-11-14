/** The label the daemon sets while it runs a project's checks on a finished job. */
export const CHECKS_LABEL = "ganger-checks";
export const CHECKS_FAILED_LABEL = "ganger-checks-failed";

export interface ChecksPlacement {
  column: "working" | "needs-you" | "review";
  status: { key: string; values?: Record<string, string | number> };
  tone: "running" | "danger" | "success";
}

/**
 * Where a finished job sits while its checks run: still working, back with you when they keep
 * failing, or in Review once they pass. Null when the project has no checks.
 */
export function checksPlacement(
  labels: Record<string, string> | undefined,
): ChecksPlacement | null {
  switch (labels?.[CHECKS_LABEL]) {
    case "running":
      return {
        column: "working",
        status: { key: "project.checks.status.running" },
        tone: "running",
      };
    case "fixing":
      return {
        column: "working",
        status: { key: "project.checks.status.fixing" },
        tone: "running",
      };
    case "failed":
      return {
        column: "needs-you",
        status: {
          key: "project.checks.status.failed",
          values: { check: labels?.[CHECKS_FAILED_LABEL] ?? "" },
        },
        tone: "danger",
      };
    case "passed":
      return { column: "review", status: { key: "project.checks.status.passed" }, tone: "success" };
    default:
      return null;
  }
}
