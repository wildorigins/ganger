import type { ReactNode } from "react";
import type { Look } from "@/hooks/use-settings";
import type { RegisteredThemeName } from "./look";

/** Marks the page with the app's look, for the rules a theme token cannot carry. Web only. */
export function applyRootLook(_look: Look): void {}

/** Gives everything inside it the colours, fonts and corners of one look. Web only. */
export function LookVariables({
  children,
}: {
  look: Look;
  themeName: RegisteredThemeName;
  contentWidth: string | null;
  children: ReactNode;
}): ReactNode {
  return children;
}
