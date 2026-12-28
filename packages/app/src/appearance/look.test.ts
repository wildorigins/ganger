import { describe, expect, it } from "vitest";
import {
  fontSizesFor,
  nextLook,
  pickTerminalColors,
  terminalColorsFor,
  textSizeOf,
  themeNameFor,
} from "./look";
import { TERMINAL_PALETTES, type TerminalPalette } from "@/styles/terminal-palettes";
import { REGISTERED_THEMES } from "@/styles/theme";

const SURFACES = ["window", "bars", "panel", "selected", "hover"] as const;
const NOT_TEXT = new Set<string>([...SURFACES, "line"]);

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const channel = parseInt(hex.slice(at, at + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light! + 0.05) / (dark! + 0.05);
}

function tooFaintOn(palette: TerminalPalette, role: keyof TerminalPalette): string[] {
  return SURFACES.filter((surface) => contrast(palette[role], palette[surface]) < 4.5).map(
    (surface) => `${role} on ${surface}`,
  );
}

describe("Terminal colours", () => {
  it.each(Object.entries(TERMINAL_PALETTES))(
    "%s reads at 4.5 to 1 everywhere",
    (_name, palette) => {
      const roles = (Object.keys(palette) as (keyof TerminalPalette)[]).filter(
        (role) => !NOT_TEXT.has(role),
      );
      expect(roles.flatMap((role) => tooFaintOn(palette, role))).toEqual([]);
    },
  );

  it("uses Paper when the system is light and the last dark set when it is dark", () => {
    const settings = { theme: "auto", terminalDarkColors: "phosphor" } as const;
    expect(terminalColorsFor(settings, "light")).toBe("paper");
    expect(terminalColorsFor(settings, "dark")).toBe("phosphor");
  });

  it("keeps following Wild OS when the picked set already matches it", () => {
    expect(pickTerminalColors("phosphor", "auto", "dark")).toEqual({
      terminalDarkColors: "phosphor",
    });
    expect(pickTerminalColors("paper", "auto", "light")).toEqual({});
  });

  it("changes the theme when the picked set needs the other one", () => {
    expect(pickTerminalColors("paper", "auto", "dark")).toEqual({ theme: "light" });
    expect(pickTerminalColors("night", "auto", "light")).toEqual({
      theme: "dark",
      terminalDarkColors: "night",
    });
  });
});

describe("Looks", () => {
  it("goes round Wild, Terminal and Chat", () => {
    expect(nextLook("wild")).toBe("terminal");
    expect(nextLook("terminal")).toBe("chat");
    expect(nextLook("chat")).toBe("wild");
  });

  it("names a registered theme for every look", () => {
    const settings = { theme: "auto", terminalDarkColors: "night" } as const;
    expect(themeNameFor("wild", settings, "dark")).toBe("dark");
    expect(themeNameFor("chat", settings, "light")).toBe("light");
    expect(themeNameFor("terminal", settings, "dark")).toBe("terminalNight");
    expect(REGISTERED_THEMES).toHaveProperty("terminalPaper");
  });

  it("recognises a text size it set", () => {
    expect(textSizeOf(fontSizesFor("large"))).toBe("large");
    expect(textSizeOf({ ...fontSizesFor("small"), codeFontSize: 20 })).toBeNull();
  });
});
