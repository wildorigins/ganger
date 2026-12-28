import type { AppSettings, Look } from "@/hooks/use-settings";
import {
  DEFAULT_CODE_FONT_SIZE,
  DEFAULT_CONTENT_FONT_SIZE,
  DEFAULT_UI_BASE_FONT_SIZE,
  LOOKS,
  resolveContentMaxWidth,
} from "@/hooks/use-settings/storage";
import {
  THEME_OPTIONS,
  THEME_TO_UNISTYLES,
  type REGISTERED_THEMES,
  type ThemePreference,
} from "@/styles/theme";
import type { TerminalColors } from "@/styles/terminal-palettes";

export type RegisteredThemeName = keyof typeof REGISTERED_THEMES;
export type SystemScheme = "light" | "dark";

export const CHAT_COLUMN_WIDTH = 760;

const TERMINAL_THEME_NAMES = {
  night: "terminalNight",
  phosphor: "terminalPhosphor",
  paper: "terminalPaper",
} as const satisfies Record<TerminalColors, RegisteredThemeName>;

export function nextLook(look: Look): Look {
  return LOOKS[(LOOKS.indexOf(look) + 1) % LOOKS.length] ?? "wild";
}

export function isLightTheme(
  theme: ThemePreference,
  system: SystemScheme,
  contributed: SystemScheme | null = null,
): boolean {
  if (theme === "auto") return system === "light";
  if (theme === "plugin") return (contributed ?? system) === "light";
  const option = THEME_OPTIONS.find((entry) => entry.name === theme);
  return option !== undefined && "theme" in option && option.theme.colorScheme === "light";
}

/** The Terminal set in use: Paper whenever the app is light, and otherwise the last dark one. */
export function terminalColorsFor(
  settings: Pick<AppSettings, "theme" | "terminalDarkColors">,
  system: SystemScheme,
  contributed: SystemScheme | null = null,
): TerminalColors {
  return isLightTheme(settings.theme, system, contributed) ? "paper" : settings.terminalDarkColors;
}

/**
 * What picking a colour set changes. The theme only moves when it has to, so someone following
 * Wild OS goes on following it when the set they pick already matches the system.
 */
export function pickTerminalColors(
  colors: TerminalColors,
  theme: ThemePreference,
  system: SystemScheme,
  contributed: SystemScheme | null = null,
): Partial<AppSettings> {
  const light = isLightTheme(theme, system, contributed);
  if (colors === "paper") return light ? {} : { theme: "light" };
  return light ? { theme: "dark", terminalDarkColors: colors } : { terminalDarkColors: colors };
}

/** The column a tab's own look reads in. The Terminal themes already carry theirs. */
export function columnWidthFor(
  look: Look,
  settings: Pick<AppSettings, "contentMaxWidth">,
): string | null {
  if (look === "terminal") return null;
  return `${look === "chat" ? CHAT_COLUMN_WIDTH : resolveContentMaxWidth(settings)}px`;
}

/** The registered theme a look is drawn in. */
export function themeNameFor(
  look: Look,
  settings: Pick<AppSettings, "theme" | "terminalDarkColors">,
  system: SystemScheme,
  contributed: SystemScheme | null = null,
): RegisteredThemeName {
  if (look === "terminal") {
    return TERMINAL_THEME_NAMES[terminalColorsFor(settings, system, contributed)];
  }
  if (settings.theme === "plugin" && contributed) {
    return contributed === "light" ? "pluginLight" : "pluginDark";
  }
  if (settings.theme === "auto" || settings.theme === "plugin") return system;
  return THEME_TO_UNISTYLES[settings.theme];
}

export const TEXT_SIZES = ["small", "normal", "large"] as const;
export type TextSize = (typeof TEXT_SIZES)[number];
type FontSizes = Pick<AppSettings, "uiBaseFontSize" | "contentFontSize" | "codeFontSize">;

const TEXT_SIZE_STEP: Record<TextSize, number> = { small: -1, normal: 0, large: 2 };

export function fontSizesFor(size: TextSize): FontSizes {
  const step = TEXT_SIZE_STEP[size];
  return {
    uiBaseFontSize: DEFAULT_UI_BASE_FONT_SIZE + step,
    contentFontSize: DEFAULT_CONTENT_FONT_SIZE + step,
    codeFontSize: DEFAULT_CODE_FONT_SIZE + step,
  };
}

/** The named size in use, or null when the sizes were set one by one. */
export function textSizeOf(settings: FontSizes): TextSize | null {
  return (
    TEXT_SIZES.find((size) => {
      const sizes = fontSizesFor(size);
      return (
        sizes.uiBaseFontSize === settings.uiBaseFontSize &&
        sizes.contentFontSize === settings.contentFontSize &&
        sizes.codeFontSize === settings.codeFontSize
      );
    }) ?? null
  );
}
