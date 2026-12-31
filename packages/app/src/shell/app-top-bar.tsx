import { useLook } from "@/appearance/look-context";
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
import { isChatAgent } from "@ganger/protocol/agent-labels";
import { useShellTabsStore } from "@/shell/tabs/store";
import { useSessionStore } from "@/stores/session-store";
import { DEFAULT_UI_FONT_STACK } from "@/styles/theme";
import { shortenPath } from "@/utils/shorten-path";
import { useKeyboardShortcutsStore } from "@/stores/keyboard-shortcuts-store";
import { WEIGHT_MEDIUM } from "@/shell/frame-type";
import { KeyHint } from "@/shell/key-hint";
import { PlanLimitsTrigger } from "@/shell/plan-limits";
import { ToneIcon } from "@/shell/shell-icons";
import { PcIcon } from "@/sharing/pc-icon";
import { useSharing } from "@/sharing/use-sharing";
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
  const terminal = useLook() === "terminal";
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
      style={[
        styles.search,
        terminal && styles.searchTerminal,
        hovered && (terminal ? styles.searchTerminalHovered : styles.searchHovered),
      ]}
      testID="app-top-bar-search"
    >
      {terminal ? <Text style={styles.searchKeys}>{t("shell.keys.ctrlK")}</Text> : null}
      {terminal ? <Text style={styles.searchKeys}>{t("shell.header.searchShort")}</Text> : null}
      {terminal ? null : <SearchBoxContent />}
    </PressHighlight>
  );
}

function SearchBoxContent() {
  const { t } = useTranslation();
  return (
    <>
      <ToneIcon name="search" size={15} />
      <Text numberOfLines={1} style={styles.searchPlaceholder}>
        {t("shell.header.search")}
      </Text>
      <KeyHint label={t("shell.keys.ctrlK")} />
    </>
  );
}

/** The chat or job on screen, or null on any other page. */
function useFrontAgent() {
  const front = useShellTabsStore((state) =>
    state.showing ? state.layout.tabs.find((tab) => tab.id === state.layout.activeId) : undefined,
  );
  return useSessionStore((state) =>
    front?.target.kind === "agent"
      ? (state.sessions[front.serverId]?.agents.get(front.target.agentId) ?? null)
      : null,
  );
}

/** Where the chat or job on screen works, beside the name in the Terminal look. */
function FrontFolder({ cwd }: { cwd: string | null }) {
  return (
    <Text numberOfLines={1} style={styles.folder}>
      {cwd ? shortenPath(cwd) : ""}
    </Text>
  );
}

/** Which PC this window is on, once there is another one to mix it up with. */
function ThisPc() {
  const self = useSharing()?.self;
  if (!self) return null;
  return (
    <View style={styles.thisPc} testID="app-top-bar-pc">
      <PcIcon type={self.type} size={16} />
      <Text numberOfLines={1} style={styles.thisPcName}>
        {self.name}
      </Text>
    </View>
  );
}

function AppTopBar() {
  const terminal = useLook() === "terminal";
  const front = useFrontAgent();
  // A chat's own status line shows the limit.
  const showsLimit = !terminal || !isChatAgent(front?.labels);
  return (
    <WindowChromeRegion corners="both">
      <WindowChromeSafeArea
        placement="inline"
        horizontalPadding={18}
        style={[styles.bar, terminal && styles.barTerminal]}
        testID="app-top-bar"
      >
        <TitlebarDragRegion />
        <GangerLogo size={terminal ? 20 : 24} tile />
        <Text style={[styles.title, terminal && styles.titleTerminal]}>Ganger</Text>
        {terminal ? <FrontFolder cwd={front?.cwd ?? null} /> : <SearchBox />}
        <View style={styles.spacer} />
        <ThisPc />
        {showsLimit ? <PlanLimitsTrigger /> : null}
        {terminal ? <SearchBox /> : null}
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
  barTerminal: {
    height: 44,
    backgroundColor: theme.colors.surfaceSidebar,
  },
  titleTerminal: {
    width: "auto",
    fontSize: 13 * theme.textScale,
    fontWeight: theme.fontWeight.semibold,
    // The name keeps the window's own face, as every other window's title does.
    fontFamily: DEFAULT_UI_FONT_STACK,
  },
  folder: {
    flexShrink: 1,
    minWidth: 0,
    marginLeft: 8,
    fontSize: 12 * theme.textScale,
    color: theme.colors.foregroundExtraMuted,
  },
  searchTerminal: {
    width: "auto",
    height: 26,
    paddingLeft: 8,
    backgroundColor: "transparent",
  },
  searchTerminalHovered: {
    backgroundColor: theme.colors.surface2,
  },
  searchKeys: {
    fontSize: 12 * theme.textScale,
    color: theme.colors.foregroundMuted,
    textTransform: "lowercase",
  },
  title: {
    width: 190,
    fontSize: 15 * theme.textScale,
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
    fontSize: 13 * theme.textScale,
    color: theme.colors.foregroundMuted,
  },
  spacer: {
    flex: 1,
  },
  thisPc: {
    flexShrink: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 8,
  },
  thisPcName: {
    flexShrink: 1,
    fontSize: 13 * theme.textScale,
    color: theme.colors.foregroundSecondary,
  },
  beforeWindowButtons: {
    width: 6,
  },
}));
