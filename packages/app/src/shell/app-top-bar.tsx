import { useCallback, useState } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import { create } from "zustand";
import { TitlebarDragRegion } from "@/components/desktop/titlebar-drag-region";
import { resolveDesktopAppChromeLayout } from "@/components/desktop-sidebar-layout";
import { GangerLogo } from "@/components/icons/ganger-logo";
import { PressHighlight } from "@/components/ui/press-highlight";
import { AppearanceStyleBoundary } from "@/components/appearance-style-boundary";
import { useKeyboardShortcutsStore } from "@/stores/keyboard-shortcuts-store";
import { WEIGHT_MEDIUM } from "@/shell/frame-type";
import { KeyHint } from "@/shell/key-hint";
import { PlanLimitsTrigger } from "@/shell/plan-limits";
import { ToneIcon } from "@/shell/shell-icons";
import {
  WindowChromeRegion,
  WindowChromeSafeArea,
  type WindowChromeCorners,
} from "@/utils/desktop-window";

export const APP_TOP_BAR_HEIGHT = 56;

interface ShellSearchState {
  query: string;
  setQuery: (query: string) => void;
}

/** A search the board narrows its jobs by. */
export const useShellSearchStore = create<ShellSearchState>((set) => ({
  query: "",
  setQuery: (query) => set({ query }),
}));

/**
 * On desktop the Wild OS title bar spans the window and owns both top corners, so the sidebar and
 * content below it need no window control clearance and the sidebar toggle has no corner to sit in.
 */
export function resolveShellChromeLayout(
  input: Parameters<typeof resolveDesktopAppChromeLayout>[0] & { showTopBar: boolean },
): {
  sidebarCorners: WindowChromeCorners;
  contentCorners: WindowChromeCorners;
  sidebarToggleOwner: ReturnType<typeof resolveDesktopAppChromeLayout>["sidebarToggleOwner"];
} {
  if (!input.showTopBar) return resolveDesktopAppChromeLayout(input);
  return { sidebarCorners: "none", contentCorners: "none", sidebarToggleOwner: "none" };
}

/** The search box only looks like a field: pressing it opens the command palette. */
function SearchBox() {
  const { t } = useTranslation();
  const setPaletteOpen = useKeyboardShortcutsStore((state) => state.setCommandCenterOpen);
  const openPalette = useCallback(() => setPaletteOpen(true), [setPaletteOpen]);
  const [hovered, setHovered] = useState(false);
  const handleHoverIn = useCallback(() => setHovered(true), []);
  const handleHoverOut = useCallback(() => setHovered(false), []);
  return (
    <PressHighlight
      accessibilityRole="search"
      accessibilityLabel={t("shell.header.search")}
      onPress={openPalette}
      onHoverIn={handleHoverIn}
      onHoverOut={handleHoverOut}
      style={[styles.search, hovered && styles.searchHovered]}
      testID="app-top-bar-search"
    >
      <ToneIcon name="search" size={15} />
      <Text numberOfLines={1} style={styles.searchPlaceholder}>
        {t("shell.header.search")}
      </Text>
      <KeyHint label={t("shell.keys.ctrlK")} />
    </PressHighlight>
  );
}

function AppTopBar() {
  return (
    <WindowChromeRegion corners="both">
      <WindowChromeSafeArea
        placement="inline"
        horizontalPadding={18}
        style={styles.bar}
        testID="app-top-bar"
      >
        <TitlebarDragRegion />
        <GangerLogo size={24} tile />
        <Text style={styles.title}>Ganger</Text>
        <SearchBox />
        <View style={styles.spacer} />
        <PlanLimitsTrigger />
        <View style={styles.beforeWindowButtons} />
      </WindowChromeSafeArea>
    </WindowChromeRegion>
  );
}

export function ShellTopBar({ visible }: { visible: boolean }) {
  if (!visible) return null;
  return (
    <AppearanceStyleBoundary>
      <AppTopBar />
    </AppearanceStyleBoundary>
  );
}

const styles = StyleSheet.create((theme) => ({
  bar: {
    height: APP_TOP_BAR_HEIGHT,
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
    backgroundColor: theme.colors.surface0,
  },
  title: {
    width: 190,
    fontSize: 15,
    fontWeight: WEIGHT_MEDIUM,
    color: theme.colors.foreground,
  },
  search: {
    width: 460,
    flexShrink: 1,
    minWidth: 0,
    height: 34,
    borderRadius: 9,
    backgroundColor: theme.colors.surfaceSidebarSelected,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingLeft: 12,
    paddingRight: 8,
  },
  searchHovered: {
    backgroundColor: theme.colors.surfaceSidebarHover,
  },
  searchPlaceholder: {
    flex: 1,
    minWidth: 0,
    fontSize: 13,
    color: theme.colors.foregroundMuted,
  },
  spacer: {
    flex: 1,
  },
  beforeWindowButtons: {
    width: 6,
  },
}));
