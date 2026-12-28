import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View, type LayoutChangeEvent } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { LookScope } from "@/appearance/look-scope";
import { ResizeHandle } from "@/components/resize-handle";
import { RetainedPanel } from "@/components/retained-panel";
import { isWeb } from "@/constants/platform";
import { ChatDraftScreen } from "@/screens/chat-draft-screen";
import { JobScreen, type JobScreenPlace } from "@/screens/job-screen";
import { useMountedTabSet } from "@/screens/workspace/use-mounted-tab-set";
import { resizeSplit, type ShellTab } from "@/shell/tabs/model";
import { showTab } from "@/shell/tabs/routes";
import { useTabLook } from "@/shell/tabs/tab-look";
import { useShellTabsStore } from "@/shell/tabs/store";

/** Tabs kept ready behind the ones on screen, so going back to one is instant. */
const KEPT_TABS = 5;

function TabPane({
  tab,
  shown,
  focused,
  side,
  share,
}: {
  tab: ShellTab;
  shown: boolean;
  focused: boolean;
  side: "left" | "right";
  share: number;
}) {
  const pane = useRef<View>(null);
  const look = useTabLook(tab);
  const place = useMemo<JobScreenPlace>(() => ({ shown, focused }), [focused, shown]);
  useEffect(() => {
    const node = isWeb ? (pane.current as unknown as HTMLElement | null) : null;
    if (!node || !shown || focused) return;
    // Capture, so a press on a button in the other side both focuses that side and presses it.
    const focus = () => showTab(tab.id);
    node.addEventListener("pointerdown", focus, true);
    return () => node.removeEventListener("pointerdown", focus, true);
  }, [focused, shown, tab.id]);
  const screen = (
    <RetainedPanel active={shown}>
      {tab.target.kind === "agent" ? (
        <JobScreen serverId={tab.serverId} agentId={tab.target.agentId} place={place} />
      ) : (
        <ChatDraftScreen draftId={tab.target.draftId} place={place} />
      )}
    </RetainedPanel>
  );
  return (
    <View
      ref={pane}
      collapsable={false}
      style={shown ? styles.pane(side, share) : styles.hiddenPane}
      testID={shown ? `shell-pane-${side}` : undefined}
    >
      {look ? (
        <LookScope look={look.look} themeName={look.themeName}>
          <View style={styles.ownLook}>{screen}</View>
        </LookScope>
      ) : (
        screen
      )}
    </View>
  );
}

/**
 * Draws the tab in front, or two side by side. The rest of the recent ones stay mounted out of
 * sight, so their previews and terminals carry on where they were.
 */
export function ShellTabDeck({ visible }: { visible: boolean }) {
  const layout = useShellTabsStore((state) => state.layout);
  const update = useShellTabsStore((state) => state.update);
  const { tabs, activeId, split } = layout;
  const allTabIds = useMemo(() => tabs.map((tab) => tab.id), [tabs]);
  const retainedTabIds = useMemo(() => new Set(split ? [split.left, split.right] : []), [split]);
  const { mountedTabIds } = useMountedTabSet({
    activeTabId: activeId,
    allTabIds,
    cap: KEPT_TABS,
    retainedTabIds,
  });
  const [width, setWidth] = useState(0);
  const measure = useCallback(
    (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width),
    [],
  );
  const [preview, setPreview] = useState<number | null>(null);
  const ratio = preview ?? split?.ratio ?? 0.5;
  const sizes = useMemo(() => [ratio, 1 - ratio], [ratio]);
  const previewResize = useCallback((_group: string, next: number[]) => setPreview(next[0]), []);
  const resize = useCallback(
    (_group: string, next: number[]) => {
      setPreview(null);
      update((current) => resizeSplit(current, next[0]));
    },
    [update],
  );
  return (
    <View
      style={[styles.deck, !visible && styles.hiddenDeck]}
      onLayout={measure}
      testID="shell-tab-deck"
    >
      {tabs
        .filter((tab) => mountedTabIds.has(tab.id))
        .map((tab) => {
          const isRight = split?.right === tab.id;
          const onScreen = split ? isRight || split.left === tab.id : tab.id === activeId;
          let share = 1;
          if (split) share = isRight ? 1 - ratio : ratio;
          return (
            <TabPane
              key={tab.id}
              tab={tab}
              shown={visible && onScreen}
              focused={visible && tab.id === activeId}
              side={isRight ? "right" : "left"}
              share={share}
            />
          );
        })}
      {split ? (
        <View style={styles.handle}>
          <ResizeHandle
            direction="horizontal"
            groupId="shell-tabs"
            index={0}
            sizes={sizes}
            containerSize={width}
            onPreviewResizeSplit={previewResize}
            onResizeSplit={resize}
            testID="shell-split-handle"
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  deck: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    flexDirection: "row",
    backgroundColor: theme.colors.surface0,
  },
  hiddenDeck: {
    display: "none",
  },
  // Order rather than position in the list, so moving a tab to the other side does not remount it.
  pane: (side: "left" | "right", share: number) => ({
    order: side === "left" ? 0 : 2,
    flexGrow: share,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: 0,
  }),
  // Inside the scope, so the background is the tab's own look and not the app's.
  ownLook: {
    flex: 1,
    minHeight: 0,
    backgroundColor: theme.colors.surface0,
  },
  hiddenPane: {
    display: "none",
  },
  handle: {
    order: 1,
    width: 1,
    alignSelf: "stretch",
    backgroundColor: theme.colors.border,
  },
}));
