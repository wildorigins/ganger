import { useMemo, type CSSProperties, type ReactNode } from "react";
import { UnistylesRuntime } from "react-native-unistyles";
import type { Look } from "@/hooks/use-settings";
import { move } from "@/motion/move";
import { LOOK_CHANGE } from "@/motion/springs";
import type { RegisteredThemeName } from "./look";

const STYLE_ID = "ganger-look";

// Corners are written as numbers all over the app, and Unistyles bakes numbers into its classes, so
// a look cannot change them through the theme. The scope ends at a tab that has another look.
// `data-round` keeps what is a circle by nature: status dots, rings and radios.
const RULES = `
@scope ([data-look="terminal"]) to ([data-look]:not([data-look="terminal"])) {
  *:not([data-round]):not([data-round] *) { border-radius: 0 !important; }
}
@keyframes ganger-caret { 50% { opacity: 0; } }
`;

export function applyRootLook(look: Look): void {
  const { look: before } = document.documentElement.dataset;
  if (before && before !== look) {
    move(document.getElementById("root"), { opacity: [0.25, 1] }, LOOK_CHANGE);
  }
  document.documentElement.dataset.look = look;
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = RULES;
  document.head.appendChild(style);
}

/** The custom properties Unistyles writes for a theme, by the names its classes read. */
export function lookVariables(value: object, prefix = "-"): Record<string, string> {
  const variables: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    const name = `${prefix}-${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
    if (typeof entry === "string") variables[name] = entry;
    else if (typeof entry === "object" && entry !== null) {
      Object.assign(variables, lookVariables(entry, name));
    }
  }
  return variables;
}

export function LookVariables({
  look,
  themeName,
  contentWidth,
  children,
}: {
  look: Look;
  themeName: RegisteredThemeName;
  /** The column this look reads in; the theme itself carries the app's. */
  contentWidth: string | null;
  children: ReactNode;
}): ReactNode {
  const style = useMemo(() => {
    const theme = UnistylesRuntime.getTheme(themeName);
    return {
      ...lookVariables(theme),
      ...(contentWidth ? { "--content-max-width": contentWidth } : {}),
      "--ganger-ui-font": theme.fontFamily.ui,
      display: "contents",
      colorScheme: theme.colorScheme,
    } as CSSProperties;
  }, [contentWidth, themeName]);
  return (
    <div data-look={look} style={style}>
      {children}
    </div>
  );
}
