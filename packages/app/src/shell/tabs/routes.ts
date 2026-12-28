import { router } from "expo-router";
import { buildBoardRoute, buildHostDraftRoute, buildHostJobRoute } from "@/utils/host-routes";
import { closeTabs, openTab, type ShellTab } from "@/shell/tabs/model";
import { useShellTabsStore } from "@/shell/tabs/store";

const TAB_ROUTE = /^\/h\/([^/]+)\/(job|draft)\/([^/?#]+)/;
const REVIEW_ROUTE = /^\/h\/([^/]+)\/review\/([^/?#]+)/;

export function parseTabRoute(
  pathname: string,
): { serverId: string; kind: "job" | "draft"; id: string } | null {
  const match = TAB_ROUTE.exec(pathname);
  if (!match) return null;
  return {
    serverId: decodeURIComponent(match[1]),
    kind: match[2] as "job" | "draft",
    id: decodeURIComponent(match[3]),
  };
}

/** The job whose Review is on screen: its tab stays the highlighted one. */
export function parseReviewRoute(pathname: string): { serverId: string; agentId: string } | null {
  const match = REVIEW_ROUTE.exec(pathname);
  if (!match) return null;
  return { serverId: decodeURIComponent(match[1]), agentId: decodeURIComponent(match[2]) };
}

export function buildTabRoute(tab: ShellTab) {
  return tab.target.kind === "agent"
    ? buildHostJobRoute(tab.serverId, tab.target.agentId)
    : buildHostDraftRoute(tab.serverId, tab.target.draftId);
}

/**
 * Shows a tab. Moving from tab to tab replaces the address, so Back leaves for the page the first
 * one was opened from.
 */
function goToTab(tab: ShellTab): void {
  if (useShellTabsStore.getState().showing) router.replace(buildTabRoute(tab));
  else router.navigate(buildTabRoute(tab));
}

export function showTab(id: string): void {
  const tab = useShellTabsStore.getState().layout.tabs.find((entry) => entry.id === id);
  if (tab) goToTab(tab);
}

export function openShellTab(tab: ShellTab): void {
  useShellTabsStore.getState().update((layout) => openTab(layout, tab));
  goToTab(tab);
}

/** After a change to the tabs, puts the one in front on screen, or the board when none are left. */
export function followActiveTab(): void {
  const { layout, showing } = useShellTabsStore.getState();
  if (!showing) return;
  if (layout.activeId) showTab(layout.activeId);
  else router.replace(buildBoardRoute());
}

export function closeShellTabs(ids: readonly string[]): void {
  useShellTabsStore.getState().update((layout) => closeTabs(layout, ids));
  followActiveTab();
}

/** Where to open: the tab that was in front when Ganger closed, or null for the board. */
export function useTabToRestore(): ReturnType<typeof buildTabRoute> | "loading" | null {
  return useShellTabsStore((state) => {
    if (!state.hydrated) return "loading";
    const tab = state.showing
      ? state.layout.tabs.find((entry) => entry.id === state.layout.activeId)
      : undefined;
    return tab ? buildTabRoute(tab) : null;
  });
}
