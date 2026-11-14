import { describe, expect, it } from "vitest";
import { DEFAULT_JOB_PERMISSIONS } from "@ganger/protocol/jobs";
import { askingModeFor, jobNeedsAsking } from "./job-modes.js";

describe("job modes", () => {
  it("needs an asking agent unless every action is allowed", () => {
    expect(jobNeedsAsking(DEFAULT_JOB_PERMISSIONS)).toBe(true);
    expect(
      jobNeedsAsking({
        edit: "allowed",
        run: "allowed",
        install: "allowed",
        commit: "allowed",
        push: "allowed",
      }),
    ).toBe(false);
    expect(jobNeedsAsking({ ...DEFAULT_JOB_PERMISSIONS, run: "allowed", install: "allowed" })).toBe(
      true,
    );
  });

  it("moves Claude to Always Ask from any mode that acts on its own", () => {
    expect(askingModeFor("claude", undefined)).toBe("default");
    expect(askingModeFor("claude", "auto")).toBe("default");
    expect(askingModeFor("claude", "acceptEdits")).toBe("default");
    expect(askingModeFor("claude", "bypassPermissions")).toBe("default");
    expect(askingModeFor("claude", "default")).toBeNull();
    expect(askingModeFor("claude", "plan")).toBeNull();
  });

  it("moves Codex to its default approval flow", () => {
    expect(askingModeFor("codex", "full-access")).toBe("auto");
    expect(askingModeFor("codex", "auto-review")).toBe("auto");
    expect(askingModeFor("codex", "auto")).toBeNull();
  });

  it("leaves providers without an asking mode alone", () => {
    expect(askingModeFor("opencode", "build")).toBeNull();
  });
});
