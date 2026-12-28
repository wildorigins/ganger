import { createContext, useContext, type ReactNode } from "react";
import type { Look } from "@/hooks/use-settings";
import type { RegisteredThemeName } from "./look";
import { LookVariables } from "./look-dom";

export interface LookValue {
  look: Look;
  themeName: RegisteredThemeName;
  /** Set inside a tab with a look of its own, where the app's theme does not apply. */
  scoped: boolean;
  /** The width a tab with a look of its own reads at; null keeps the theme's. */
  contentWidth: string | null;
}

export const LookContext = createContext<LookValue>({
  look: "wild",
  themeName: "dark",
  scoped: false,
  contentWidth: null,
});

/** The look this part of the app is drawn in. */
export function useLook(): Look {
  return useContext(LookContext).look;
}

/** Carries a tab's own look into a menu or dialog it opens, which is drawn outside the tab. */
export function LookOverlay({ children }: { children: ReactNode }) {
  const { look, themeName, scoped, contentWidth } = useContext(LookContext);
  if (!scoped) return children;
  return (
    <LookVariables look={look} themeName={themeName} contentWidth={contentWidth}>
      {children}
    </LookVariables>
  );
}
