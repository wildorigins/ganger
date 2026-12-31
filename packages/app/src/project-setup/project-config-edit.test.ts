import { describe, expect, it } from "vitest";
import { previewScriptName } from "@ganger/protocol/job-preview";
import {
  githubRepo,
  readChecks,
  readPackageScripts,
  readRunCommand,
  readSetupScript,
  shortenHome,
  withChecks,
  withRunCommand,
  withSetupScript,
} from "@/project-setup/project-config-edit";

describe("setup script", () => {
  it("reads one command per line and saves them as a list", () => {
    const config = withSetupScript(
      { scripts: { keep: { command: "x" } } },
      "npm ci\n\n  \ncp a b\n",
    );
    expect(config.worktree?.setup).toEqual(["npm ci", "cp a b"]);
    expect(config.scripts).toEqual({ keep: { command: "x" } });
    expect(readSetupScript(config)).toBe("npm ci\ncp a b");
    expect(readSetupScript({ worktree: { setup: "make" } })).toBe("make");
    expect(withSetupScript(config, " ").worktree?.setup).toBeUndefined();
  });
});

describe("run command", () => {
  it("saves a service and names it as Preview's", () => {
    const config = withRunCommand({}, "npm run dev -- --port $PORT");
    expect(config.scripts?.app).toEqual({
      type: "service",
      command: "npm run dev -- --port $PORT",
    });
    expect(config.jobs?.previewScript).toBe("app");
    expect(readRunCommand(config)).toBe("npm run dev -- --port $PORT");
  });

  it("uses the project's own service when it has one", () => {
    const config = { scripts: { web: { type: "service", command: "vite" } } };
    expect(previewScriptName(config)).toBe("web");
    expect(readRunCommand(config)).toBe("vite");
    expect(withRunCommand(config, "vite --host").scripts?.web?.command).toBe("vite --host");
  });
});

describe("checks", () => {
  it("suggests the usual checks, off, for the scripts the project has", () => {
    expect(readChecks(null, { test: "vitest", lint: "eslint .", dev: "vite" })).toEqual([
      { name: "Tests", command: "npm test", enabled: false },
      { name: "Lint", command: "npm run lint", enabled: false },
    ]);
  });

  it("uses saved checks once there are some", () => {
    const config = withChecks({}, [{ name: "Tests", command: "make test", enabled: true }]);
    expect(readChecks(config, { lint: "x" })).toEqual([
      { name: "Tests", command: "make test", enabled: true },
    ]);
  });
});

describe("helpers", () => {
  it("reads the GitHub repository from a remote", () => {
    expect(githubRepo("git@github.com:acme/booking-app.git")).toBe("acme/booking-app");
    expect(githubRepo("https://github.com/acme/storefront")).toBe("acme/storefront");
    expect(githubRepo("https://gitlab.com/acme/x.git")).toBeNull();
  });

  it("writes home as ~", () => {
    expect(shortenHome("/home/dan/Projects/booking-app")).toBe("~/Projects/booking-app");
    expect(shortenHome("/var/tmp/x")).toBe("/var/tmp/x");
  });

  it("reads package.json scripts", () => {
    expect(readPackageScripts('{"scripts":{"test":"vitest","n":1}}')).toEqual({ test: "vitest" });
    expect(readPackageScripts("not json")).toBeNull();
  });
});
