import { useMemo, type ReactNode } from "react";
import { ScopedThemeContext } from "react-native-unistyles";
import { useAppSettings, type Look } from "@/hooks/use-settings";
import { columnWidthFor, type RegisteredThemeName } from "./look";
import { LookContext } from "./look-context";
import { LookVariables } from "./look-dom";

/** Draws its children in one look, whatever the rest of the app uses. */
export function LookScope({
  look,
  themeName,
  children,
}: {
  look: Look;
  themeName: RegisteredThemeName;
  children: ReactNode;
}) {
  const { settings } = useAppSettings();
  const contentWidth = columnWidthFor(look, settings);
  const value = useMemo(
    () => ({ look, themeName, scoped: true, contentWidth }),
    [contentWidth, look, themeName],
  );
  // Unistyles bakes a theme's numbers into the tree, so another theme needs a fresh one.
  return (
    <LookContext.Provider value={value}>
      <ScopedThemeContext.Provider value={themeName as never}>
        <LookVariables
          key={`${look}:${themeName}`}
          look={look}
          themeName={themeName}
          contentWidth={contentWidth}
        >
          {children}
        </LookVariables>
      </ScopedThemeContext.Provider>
    </LookContext.Provider>
  );
}
