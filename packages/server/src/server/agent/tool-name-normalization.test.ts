import { describe, expect, it } from "vitest";

import { getGangerToolLeafName, isGangerToolName } from "@ganger/protocol/tool-name-normalization";

describe("isGangerToolName", () => {
  it("detects Claude Code format", () => {
    expect(isGangerToolName("mcp__ganger__create_agent")).toBe(true);
    expect(isGangerToolName("mcp__ganger__list_agents")).toBe(true);
  });

  it("detects ganger_voice variant", () => {
    expect(isGangerToolName("mcp__ganger_voice__create_agent")).toBe(true);
    expect(isGangerToolName("ganger_voice.create_agent")).toBe(true);
  });

  it("excludes speak tools", () => {
    expect(isGangerToolName("mcp__ganger_voice__speak")).toBe(false);
    expect(isGangerToolName("mcp__ganger__speak")).toBe(false);
    expect(isGangerToolName("ganger.speak")).toBe(false);
  });

  it("detects Codex dot format", () => {
    expect(isGangerToolName("ganger.create_agent")).toBe(true);
  });

  it("rejects non-ganger tools", () => {
    expect(isGangerToolName("Bash")).toBe(false);
    expect(isGangerToolName("Read")).toBe(false);
    expect(isGangerToolName("mcp__other_server__some_tool")).toBe(false);
  });
});

describe("getGangerToolLeafName", () => {
  it("extracts leaf from Claude Code format", () => {
    expect(getGangerToolLeafName("mcp__ganger__create_agent")).toBe("create_agent");
  });

  it("extracts leaf from Codex format", () => {
    expect(getGangerToolLeafName("ganger.create_agent")).toBe("create_agent");
    expect(getGangerToolLeafName("ganger.list_agents")).toBe("list_agents");
  });

  it("returns null for non-ganger tools", () => {
    expect(getGangerToolLeafName("Bash")).toBeNull();
  });
});
