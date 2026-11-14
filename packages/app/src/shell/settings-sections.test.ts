import { describe, expect, it } from "vitest";
import { buildGangerSettingsRoute, gangerSettingsSectionFromPath } from "./settings-sections";
import { isSettingsPath } from "./settings-return";

describe("gangerSettingsSectionFromPath", () => {
  it("names the section a Settings page shows", () => {
    expect(gangerSettingsSectionFromPath("/settings/connections")).toBe("connections");
    expect(gangerSettingsSectionFromPath("/settings/mcp-servers/")).toBe("mcp-servers");
    expect(gangerSettingsSectionFromPath(String(buildGangerSettingsRoute("storage")))).toBe(
      "storage",
    );
  });

  it("is null for Paseo's own settings pages and everything else", () => {
    expect(gangerSettingsSectionFromPath("/settings/general")).toBeNull();
    expect(gangerSettingsSectionFromPath("/settings/hosts/abc/connections")).toBeNull();
    expect(gangerSettingsSectionFromPath("/board")).toBeNull();
  });
});

describe("isSettingsPath", () => {
  it("covers Settings and its pages only", () => {
    expect(isSettingsPath("/settings")).toBe(true);
    expect(isSettingsPath("/settings/network")).toBe(true);
    expect(isSettingsPath("/settingsx")).toBe(false);
    expect(isSettingsPath("/board")).toBe(false);
  });
});
