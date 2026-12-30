import { usePathname } from "expo-router";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { AppearanceStyleBoundary } from "@/components/appearance-style-boundary";
import { useIsCompactFormFactor } from "@/constants/layout";
import { useKeyboardActionHandler } from "@/hooks/use-keyboard-action-handler";
import type {
  KeyboardActionDefinition,
  KeyboardActionId,
} from "@/keyboard/keyboard-action-dispatcher";
import { usePageArrival } from "@/motion/page";
import { isSettingsPath } from "@/shell/settings-return";
import {
  agentTab,
  openTab,
  reopenClosedTab,
  tabAtDigit,
  tabAtOffset,
  type ShellTab,
} from "@/shell/tabs/model";
import { closeShellTabs, parseReviewRoute, parseTabRoute, showTab } from "@/shell/tabs/routes";
import { useShellTabsStore } from "@/shell/tabs/store";
import { ShellTabDeck } from "@/shell/tabs/tab-deck";
import { ShellTabStrip, useShellTabInfos } from "@/shell/tabs/tab-strip";
import { toggleSplit, useNewChat } from "@/shell/tabs/use-tab-actions";
import { parseHostWorkspaceRouteFromPathname } from "@/utils/host-routes";

const HOST_INDEX = /^\/h\/[^/]+\/?$/;
/** The rail from the top. A chat, job or review counts as Chats, just under the Board. */
const RAIL_PATHS = ["/board", "/chats", "/jobs", "/templates", "/schedules", "/settings"];
const CHATS_PLACE = 1;

function railOrder(pathname: string): number {
  const place = RAIL_PATHS.findIndex((path) => pathname.startsWith(path));
  return place < 0 ? CHATS_PLACE : place;
}

const NO_TABS_SHOWN: readonly string[] = [];

/** Keeps the tabs in step with the address, whichever part of the app changed it. */
function useTabsFollowAddress(pathname: string, enabled: boolean) {
  const hydrated = useShellTabsStore((state) => state.hydrated);
  const update = useShellTabsStore((state) => state.update);
  const setShowing = useShellTabsStore((state) => state.setShowing);
  const isCompact = useIsCompactFormFactor();
  useLayoutEffect(() => {
    if (!hydrated) return;
    // A phone goes from page to page, so opening a chat there must not replace the page behind it.
    if (isCompact) setShowing(false);
    if (!enabled) return;
    // The way in, before anything has been chosen.
    if (pathname === "/" || HOST_INDEX.test(pathname)) return;
    const route = parseTabRoute(pathname);
    const reviewed = parseReviewRoute(pathname);
    setShowing(route !== null || reviewed !== null);
    if (route?.kind === "job")
      update((layout) => openTab(layout, agentTab(route.serverId, route.id)));
    else if (reviewed)
      update((layout) => openTab(layout, agentTab(reviewed.serverId, reviewed.agentId)));
    else if (route) {
      const { tabs } = useShellTabsStore.getState().layout;
      const draft = tabs.find(
        (tab) => tab.target.kind === "draft" && tab.target.draftId === route.id,
      );
      if (draft) update((layout) => openTab(layout, draft));
    }
  }, [enabled, hydrated, isCompact, pathname, setShowing, update]);
}

/** Closes the tab of a chat or job that is archived while it is open. */
function useCloseArchived(tabs: readonly ShellTab[]) {
  const infos = useShellTabInfos(tabs);
  const live = useRef(new Set<string>());
  useEffect(() => {
    const gone: string[] = [];
    tabs.forEach((tab, index) => {
      const info = infos[index];
      if (!info?.loaded) return;
      if (!info.archived) live.current.add(tab.id);
      else if (live.current.delete(tab.id)) gone.push(tab.id);
    });
    if (gone.length > 0) closeShellTabs(gone);
  }, [infos, tabs]);
}

const TAB_ACTIONS: readonly KeyboardActionId[] = [
  "workspace.tab.menu.open",
  "workspace.tab.target.agent",
  "workspace.tab.close-current",
  "workspace.tab.reopen",
  "workspace.tab.rename-current",
  "workspace.tab.navigate-index",
  "workspace.tab.navigate-relative",
  "workspace.pane.split.right",
];

function useTabShortcuts(enabled: boolean) {
  const newChat = useNewChat();
  const handle = useCallback(
    (action: KeyboardActionDefinition): boolean => {
      const { layout, showing, update, setRenaming } = useShellTabsStore.getState();
      const go = (id: string | null) => {
        if (id) showTab(id);
        return id !== null;
      };
      switch (action.id) {
        case "workspace.tab.menu.open":
        case "workspace.tab.target.agent":
          newChat();
          return true;
        case "workspace.tab.close-current":
          if (showing && layout.activeId) closeShellTabs([layout.activeId]);
          return true;
        case "workspace.tab.reopen":
          if (layout.closed.length === 0) return false;
          update(reopenClosedTab);
          return go(useShellTabsStore.getState().layout.activeId);
        case "workspace.tab.rename-current": {
          const tab = layout.tabs.find((entry) => entry.id === layout.activeId);
          if (!showing || tab?.target.kind !== "agent") return false;
          setRenaming(tab.id);
          return true;
        }
        case "workspace.tab.navigate-index":
          return go(tabAtDigit(layout, action.index));
        case "workspace.tab.navigate-relative":
          return go(tabAtOffset(layout, action.delta));
        case "workspace.pane.split.right":
          if (showing) toggleSplit();
          return showing;
        default:
          return false;
      }
    },
    [newChat],
  );
  useKeyboardActionHandler({
    handlerId: "shell-tabs",
    actions: TAB_ACTIONS,
    enabled,
    priority: 50,
    handle,
  });
}

/**
 * The open chats and jobs around the app's pages: the strip above them, and the tab in front drawn
 * over the page its address names. Workspaces have tabs of their own and Settings has none.
 */
export function ShellTabs({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const pathname = usePathname();
  const layout = useShellTabsStore((state) => state.layout);
  const { tabs, activeId, split } = layout;
  const hasOwnTabs = parseHostWorkspaceRouteFromPathname(pathname) !== null;
  const onTab = enabled && parseTabRoute(pathname) !== null;
  const onReview = enabled && parseReviewRoute(pathname) !== null;
  const activeTab = tabs.findIndex((tab) => tab.id === activeId);
  // Two tabs side by side are one page, whichever of them is in use.
  const tabPlace = split && !onReview ? `${split.left}+${split.right}` : activeId;
  const page = useRef<View>(null);
  usePageArrival(page, {
    id: onTab ? `tab:${tabPlace}` : pathname,
    kind: onTab ? "tab" : "page",
    order: activeTab,
    railPlace: railOrder(pathname),
  });
  const showStrip = enabled && tabs.length > 0 && !hasOwnTabs && !isSettingsPath(pathname);
  useTabsFollowAddress(pathname, enabled);
  useCloseArchived(tabs);
  useTabShortcuts(enabled && !hasOwnTabs);
  const focusedId = onTab || onReview ? activeId : null;
  const shownIds = useMemo(() => {
    if (!focusedId) return NO_TABS_SHOWN;
    return split && !onReview ? [split.left, split.right] : [focusedId];
  }, [focusedId, onReview, split]);
  return (
    <View style={styles.root}>
      {showStrip ? (
        <AppearanceStyleBoundary>
          <View style={styles.strip}>
            <ShellTabStrip shownIds={shownIds} focusedId={focusedId} />
          </View>
        </AppearanceStyleBoundary>
      ) : null}
      <View ref={page} style={styles.page}>
        {children}
        {enabled ? (
          <AppearanceStyleBoundary>
            <ShellTabDeck visible={onTab} />
          </AppearanceStyleBoundary>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    minWidth: 0,
  },
  strip: {
    flexShrink: 0,
  },
  page: {
    flex: 1,
    minHeight: 0,
  },
});
