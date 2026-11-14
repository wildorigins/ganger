import { describe, expect, it } from "vitest";
import { projectNameFromPath, selectSplashStatus, splashStatusText } from "./splash-status.js";
import { SPLASH_STRINGS } from "./splash-strings.js";

const idle = { projectName: null, runningJobs: 0, checkingAgents: false, failure: null };

describe("selectSplashStatus", () => {
  it("opens the board on a normal start", () => {
    expect(selectSplashStatus(idle)).toEqual({ kind: "opening-board" });
  });

  it("puts a failure ahead of everything else", () => {
    expect(
      selectSplashStatus({
        projectName: "booking-app",
        runningJobs: 3,
        checkingAgents: true,
        failure: "timeout",
      }),
    ).toEqual({ kind: "failed", failure: "timeout" });
  });

  it("prefers the project, then running jobs, then a slow connection", () => {
    expect(selectSplashStatus({ ...idle, projectName: "booking-app", runningJobs: 2 })).toEqual({
      kind: "opening-project",
      name: "booking-app",
    });
    expect(selectSplashStatus({ ...idle, runningJobs: 2, checkingAgents: true })).toEqual({
      kind: "picking-up-jobs",
      count: 2,
    });
    expect(selectSplashStatus({ ...idle, checkingAgents: true })).toEqual({
      kind: "checking-agents",
    });
  });
});

describe("splashStatusText", () => {
  it("writes the board's four lines", () => {
    const text = (status: Parameters<typeof splashStatusText>[0]) =>
      splashStatusText(status, SPLASH_STRINGS.en, "en");
    expect(text({ kind: "opening-board" })).toBe("Opening your board");
    expect(text({ kind: "checking-agents" })).toBe("Checking your agents");
    expect(text({ kind: "picking-up-jobs", count: 3 })).toBe("Picking up 3 running jobs");
    expect(text({ kind: "opening-project", name: "booking-app" })).toBe("Opening booking-app");
  });
});

describe("projectNameFromPath", () => {
  it("uses the folder's name", () => {
    expect(projectNameFromPath("/home/dan/code/booking-app")).toBe("booking-app");
    expect(projectNameFromPath("/home/dan/code/booking-app/")).toBe("booking-app");
    expect(projectNameFromPath("C:\\Users\\dan\\booking-app")).toBe("booking-app");
    expect(projectNameFromPath(null)).toBeNull();
    expect(projectNameFromPath("/")).toBeNull();
  });
});
