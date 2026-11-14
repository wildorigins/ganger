import { describe, expect, it } from "vitest";
import {
  classifyJobCommand,
  DEFAULT_JOB_LIMITS,
  installRegistryHost,
  JOB_LABELS,
  readJobLimits,
  readJobPermissions,
} from "./jobs.js";

describe("classifyJobCommand", () => {
  it.each([
    ["npm test", "run"],
    ["yarn test", "run"],
    ["bundle exec rspec", "run"],
    ["npm install date-fns", "install"],
    ["yarn", "install"],
    ["pip install requests", "install"],
    ["cd web && pnpm add zod", "install"],
    ["git status", "run"],
    ["git add -A && git commit -m 'Settings page'", "commit"],
    ["git push origin HEAD", "push"],
    ["gh pr create --fill", "push"],
    ["git commit -m x && git push", "push"],
  ])("reads %s as %s", (command, action) => {
    expect(classifyJobCommand(command)).toBe(action);
  });
});

describe("installRegistryHost", () => {
  it("names the registry an install reaches", () => {
    expect(installRegistryHost("npm install date-fns")).toBe("registry.npmjs.org");
    expect(installRegistryHost("cd api && pip install flask")).toBe("pypi.org");
    expect(installRegistryHost("cargo add serde")).toBe("crates.io");
  });

  it("has nothing to say about commands that install nothing", () => {
    expect(installRegistryHost("npm test")).toBeNull();
  });
});

describe("job settings in labels", () => {
  it("uses the defaults until a level or limit is set", () => {
    expect(readJobPermissions({})).toEqual({
      edit: "allowed",
      run: "ask",
      install: "ask",
      commit: "allowed",
      push: "never",
    });
    expect(readJobLimits(undefined)).toEqual(DEFAULT_JOB_LIMITS);
  });

  it("reads the levels and limits a job carries, ignoring anything unknown", () => {
    const labels = {
      [JOB_LABELS.permission("install")]: "allowed",
      [JOB_LABELS.permission("push")]: "sometimes",
      [JOB_LABELS.stopMinutes]: "90",
      [JOB_LABELS.stopTokens]: "zero",
    };
    expect(readJobPermissions(labels).install).toBe("allowed");
    expect(readJobPermissions(labels).push).toBe("never");
    expect(readJobLimits(labels)).toEqual({ minutes: 90, tokens: DEFAULT_JOB_LIMITS.tokens });
  });
});
