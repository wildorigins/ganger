import { useCallback, useMemo } from "react";
import { useColorScheme } from "react-native";
import { nextLook, themeNameFor, type RegisteredThemeName } from "@/appearance/look";
import { useContributedThemes } from "@/appearance/provider";
import { useAppSettings, type Look } from "@/hooks/use-settings";
import { setTabLook, type ShellTab } from "@/shell/tabs/model";
import { useShellTabsStore } from "@/shell/tabs/store";

/** What the tab menu offers: the app's look, then each look by name. */
export const TAB_LOOKS: readonly { look: Look | null; label: string }[] = [
  { look: null, label: "tabs.menu.lookApp" },
  { look: "wild", label: "tabs.menu.lookWild" },
  { look: "terminal", label: "tabs.menu.lookTerminal" },
  { look: "chat", label: "tabs.menu.lookChat" },
];

export function pickTabLook(id: string, look: Look | null): void {
  useShellTabsStore.getState().update((layout) => setTabLook(layout, id, look));
}

/** The look a tab draws itself in, or null while it follows the app's. */
export function useTabLook(tab: ShellTab): { look: Look; themeName: RegisteredThemeName } | null {
  const { settings } = useAppSettings();
  const { selected } = useContributedThemes();
  const system = useColorScheme() === "light" ? "light" : "dark";
  const look = settings.lookPerTab ? (tab.look ?? null) : null;
  return useMemo(() => {
    if (!look || look === settings.look) return null;
    const contributed = selected?.theme.colorScheme ?? null;
    return { look, themeName: themeNameFor(look, settings, system, contributed) };
  }, [look, selected, settings, system]);
}

/** Moves to the next look: the tab's in front when it has its own, and otherwise the app's. */
export function useCycleLook(): () => void {
  const { settings, updateSettings } = useAppSettings();
  return useCallback(() => {
    const { layout, showing } = useShellTabsStore.getState();
    const front = layout.tabs.find((tab) => tab.id === layout.activeId);
    if (settings.lookPerTab && showing && front?.look) {
      pickTabLook(front.id, nextLook(front.look));
      return;
    }
    void updateSettings({ look: nextLook(settings.look) });
  }, [settings.look, settings.lookPerTab, updateSettings]);
}
