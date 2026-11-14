import { formatPickingUpJobs, type SplashLocale, type SplashStrings } from "./splash-strings.js";

export type SplashFailure = "service" | "window" | "timeout";

export interface SplashStartupState {
  /** Set when Ganger was started from a project folder. */
  projectName: string | null;
  /** Jobs the daemon is still running from before Ganger was reopened. */
  runningJobs: number;
  /** A connection has been under test for longer than a moment. */
  checkingAgents: boolean;
  failure: SplashFailure | null;
}

export type SplashStatus =
  | { kind: "failed"; failure: SplashFailure }
  | { kind: "opening-project"; name: string }
  | { kind: "picking-up-jobs"; count: number }
  | { kind: "checking-agents" }
  | { kind: "opening-board" };

// The most specific thing that is really happening wins: a failure, then what the person
// asked to open, then work already under way, then a slow connection.
export function selectSplashStatus(state: SplashStartupState): SplashStatus {
  if (state.failure) return { kind: "failed", failure: state.failure };
  if (state.projectName) return { kind: "opening-project", name: state.projectName };
  if (state.runningJobs > 0) return { kind: "picking-up-jobs", count: state.runningJobs };
  if (state.checkingAgents) return { kind: "checking-agents" };
  return { kind: "opening-board" };
}

export function splashStatusText(
  status: SplashStatus,
  strings: SplashStrings,
  locale: SplashLocale,
): string {
  switch (status.kind) {
    case "failed":
      if (status.failure === "service") return strings.failedService;
      if (status.failure === "window") return strings.failedWindow;
      return strings.failedTimeout;
    case "opening-project":
      return strings.openingProject.replace("{name}", status.name);
    case "picking-up-jobs":
      return formatPickingUpJobs(strings, locale, status.count);
    case "checking-agents":
      return strings.checkingAgents;
    case "opening-board":
      return strings.openingBoard;
  }
}

/** The folder name Ganger shows for a project opened from a path. */
export function projectNameFromPath(projectPath: string | null): string | null {
  if (!projectPath) return null;
  const trimmed = projectPath.trim().replace(/[\\/]+$/, "");
  if (!trimmed) return null;
  const name = trimmed.split(/[\\/]/).pop() ?? "";
  return name || null;
}
