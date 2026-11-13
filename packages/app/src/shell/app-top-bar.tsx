import { router, usePathname } from "expo-router";
import { Search, Settings } from "lucide-react-native";
import { useCallback } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { create } from "zustand";
import { TitlebarDragRegion } from "@/components/desktop/titlebar-drag-region";
import { resolveDesktopAppChromeLayout } from "@/components/desktop-sidebar-layout";
import { GangerLogo } from "@/components/icons/ganger-logo";
import { Button } from "@/components/ui/button";
import { AppearanceStyleBoundary } from "@/components/appearance-style-boundary";
import { ShellTextInput } from "@/shell/shell-text-input";
import {
  WindowChromeRegion,
  WindowChromeSafeArea,
  type WindowChromeCorners,
} from "@/utils/desktop-window";
import { buildBoardRoute } from "@/utils/host-routes";
import type { Theme } from "@/styles/theme";

export const APP_TOP_BAR_HEIGHT = 56;

interface ShellSearchState {
  query: string;
  setQuery: (query: string) => void;
}

/** The title bar's search, which the board reads to narrow its jobs. */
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

const ThemedSearch = withUnistyles(Search);
const secondaryIconMapping = (theme: Theme) => ({ color: theme.colors.foregroundSecondary });

function AppTopBar() {
  const { t } = useTranslation();
  const pathname = usePathname();
  const setQuery = useShellSearchStore((state) => state.setQuery);

  const handleChangeText = useCallback(
    (text: string) => {
      setQuery(text);
      // The board is where search results live.
      if (text && pathname !== "/board") router.navigate(buildBoardRoute());
    },
    [pathname, setQuery],
  );
  const openSettings = useCallback(() => router.navigate("/settings"), []);

  return (
    <WindowChromeRegion corners="both">
      <WindowChromeSafeArea
        placement="inline"
        horizontalPadding={18}
        style={styles.bar}
        testID="app-top-bar"
      >
        <TitlebarDragRegion />
        <View style={styles.brand}>
          <GangerLogo size={24} tile />
          <Text style={styles.title}>Ganger</Text>
        </View>
        <View style={styles.search}>
          <ThemedSearch size={15} strokeWidth={2} uniProps={secondaryIconMapping} />
          <ShellTextInput
            initialValue=""
            onChangeText={handleChangeText}
            placeholder={t("board.shell.searchPlaceholder")}
            accessibilityLabel={t("board.shell.search")}
            style={styles.searchInput}
            testID="app-top-bar-search"
          />
        </View>
        <View style={styles.spacer} />
        <Button
          variant="ghost"
          size="sm"
          leftIcon={Settings}
          accessibilityLabel={t("board.shell.settings")}
          onPress={openSettings}
        />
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
    gap: theme.spacing[3],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
    backgroundColor: theme.colors.surface0,
  },
  brand: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
    width: 226,
  },
  title: {
    fontSize: 15,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
  },
  search: {
    width: 460,
    flexShrink: 1,
    height: 34,
    borderRadius: 9,
    // The boards fill the search box with a faint tint of the text colour in both themes.
    backgroundColor: theme.colors.interactionHighlight,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingHorizontal: theme.spacing[3],
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    height: 34,
    fontSize: 13,
    color: theme.colors.foreground,
    fontFamily: theme.fontFamily.ui,
  },
  spacer: {
    flex: 1,
  },
}));
