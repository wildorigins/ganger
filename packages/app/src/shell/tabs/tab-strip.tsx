import { useLook } from "@/appearance/look-context";
import { useCallback, useMemo, useRef, useState } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { Columns2, List, MessageSquare, Plus } from "lucide-react-native";
import { useStoreWithEqualityFn } from "zustand/traditional";
import equal from "fast-deep-equal";
import { isChatAgent } from "@ganger/protocol/agent-labels";
import { ToneDot } from "@/board/board-card";
import { agentNameFor } from "@/connections/agent-name";
import {
  Combobox,
  ComboboxItem,
  type ComboboxOption,
  type ComboboxProps,
} from "@/components/ui/combobox";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { PressHighlight } from "@/components/ui/press-highlight";
import {
  ResolvedWorkspaceDesktopTabsRow,
  type ResolvedWorkspaceDesktopTabRowItem,
  type WorkspaceTabStrip,
} from "@/screens/workspace/workspace-desktop-tabs-row";
import type { WorkspaceTabMenuEntry } from "@/screens/workspace/workspace-tab-menu";
import type { WorkspaceTabDescriptor } from "@/screens/workspace/workspace-tabs-types";
import { WEIGHT_MEDIUM } from "@/shell/frame-type";
import { ShellTextInput } from "@/shell/shell-text-input";
import { reorderTabs, type ShellTab } from "@/shell/tabs/model";
import { closeShellTabs, showTab } from "@/shell/tabs/routes";
import { useShellTabsStore } from "@/shell/tabs/store";
import { pickTabLook, TAB_LOOKS } from "@/shell/tabs/tab-look";
import { useSettings } from "@/hooks/use-settings";
import { readShellTabInfo, type ShellTabInfo, type ShellTabStatus } from "@/shell/tabs/tab-status";
import {
  openBeside,
  toggleSplit,
  useNewChat,
  useShellTabActions,
} from "@/shell/tabs/use-tab-actions";
import { useSessionStore } from "@/stores/session-store";
import type { Theme } from "@/styles/theme";

const PINNED_WIDTH = 38;
const METRICS = {
  minTabWidth: 120,
  maxTabWidth: 200,
  tabIconWidth: 18,
  tabContentGap: 8,
  tabHorizontalPadding: 8,
  // Room for the mark and, on the tab in front, the close button.
  closeButtonWidth: 30,
  scrollsAtMinimumWidth: true,
};
const TERMINAL_METRICS = {
  ...METRICS,
  // The number takes the badge's place.
  tabIconWidth: 8,
  tabHorizontalPadding: 12,
};
/** The new chat, split and list buttons with their gaps. */
const ACTIONS_WIDTH = 140;

const STATUS_KEYS: Record<NonNullable<ShellTabStatus>, string> = {
  working: "tabs.status.working",
  "needs-you": "tabs.status.needsYou",
  review: "tabs.status.review",
};

const mutedMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const secondaryMapping = (theme: Theme) => ({ color: theme.colors.foregroundSecondary });
const ThemedPlus = withUnistyles(Plus, secondaryMapping);
const ThemedColumns = withUnistyles(Columns2, secondaryMapping);
const ThemedList = withUnistyles(List, secondaryMapping);
const ThemedChat = withUnistyles(MessageSquare, mutedMapping);
const ThemedSpinner = withUnistyles(LoadingSpinner, (theme: Theme) => ({
  color: theme.colors.accent,
}));

const TERMINAL_ACTIONS_WIDTH = 150;

const NO_INFO: ShellTabInfo = {
  title: null,
  provider: null,
  workspaceId: null,
  status: null,
  loaded: true,
  archived: false,
};

export function useShellTabInfos(tabs: readonly ShellTab[]): ShellTabInfo[] {
  return useStoreWithEqualityFn(
    useSessionStore,
    (state) =>
      tabs.map((tab) =>
        tab.target.kind === "agent"
          ? readShellTabInfo(state.sessions, tab.serverId, tab.target.agentId)
          : NO_INFO,
      ),
    equal,
  );
}

function noop() {}

function StatusMark({ status }: { status: ShellTabStatus }) {
  const terminal = useLook() === "terminal";
  if (status === "working" && terminal) {
    return (
      <Text selectable={false} style={styles.workingGlyph}>
        ◐
      </Text>
    );
  }
  if (status === "working") return <ThemedSpinner size={11} />;
  if (status === "needs-you") return <ToneDot tone="danger" />;
  if (status === "review") return <ToneDot tone="warning" />;
  return null;
}

/** The agent's letter. Codex carries an X, as on the boards, beside Claude's C. */
function ProviderLetter({ provider }: { provider: string | null }) {
  return (
    <View style={styles.badge}>
      {provider ? (
        <Text style={styles.badgeText} selectable={false}>
          {provider === "codex" ? "X" : agentNameFor(provider, undefined).charAt(0).toUpperCase()}
        </Text>
      ) : (
        <ThemedChat size={11} />
      )}
    </View>
  );
}

/** What a tab starts with: its number in the Terminal look, as Alt 1 to 9 picks it. */
function TabMark({ provider, position }: { provider: string | null; position: number }) {
  if (useLook() !== "terminal") return <ProviderLetter provider={provider} />;
  return (
    <Text selectable={false} style={styles.number}>
      {position}
    </Text>
  );
}

function RenameField({
  title,
  onSave,
  onCancel,
}: {
  title: string;
  onSave: (name: string) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const text = useRef(title);
  const done = useRef(false);
  const change = useCallback((next: string) => {
    text.current = next;
  }, []);
  const save = useCallback(() => {
    if (done.current) return;
    done.current = true;
    onSave(text.current);
  }, [onSave]);
  const keyPress = useCallback(
    (event: { nativeEvent: { key: string }; stopPropagation?: () => void }) => {
      // The row's own keys, such as Space to drag, must not see what is typed here.
      event.stopPropagation?.();
      if (event.nativeEvent.key !== "Escape" || done.current) return;
      done.current = true;
      onCancel();
    },
    [onCancel],
  );
  return (
    <ShellTextInput
      autoFocus
      selectTextOnFocus
      initialValue={title}
      onChangeText={change}
      onSubmitEditing={save}
      onBlur={save}
      onKeyPress={keyPress}
      maxLength={200}
      accessibilityLabel={t("tabs.renameLabel")}
      style={styles.renameInput}
      testID="shell-tab-rename"
    />
  );
}

function TabContent({
  tab,
  info,
  label,
  highlighted,
  showsClose,
  editing,
  position,
}: {
  tab: ShellTab;
  info: ShellTabInfo;
  label: string;
  highlighted: boolean;
  showsClose: boolean;
  editing: boolean;
  position: number;
}) {
  const actions = useShellTabActions();
  const save = useCallback((name: string) => actions.saveName(tab, name), [actions, tab]);
  const cancel = useCallback(() => useShellTabsStore.getState().setRenaming(null), []);
  if (editing) {
    return (
      <View style={[styles.content, styles.contentEditing]}>
        <TabMark provider={info.provider} position={position} />
        <RenameField title={info.title ?? ""} onSave={save} onCancel={cancel} />
      </View>
    );
  }
  if (tab.pinned) {
    return (
      <View style={styles.contentPinned}>
        <TabMark provider={info.provider} position={position} />
        {info.status ? (
          <View style={styles.pinnedMark}>
            <StatusMark status={info.status} />
          </View>
        ) : null}
      </View>
    );
  }
  return (
    <View style={[styles.content, showsClose && styles.contentWithClose]}>
      <TabMark provider={info.provider} position={position} />
      <Text
        numberOfLines={1}
        selectable={false}
        style={[styles.label, highlighted && styles.labelActive]}
      >
        {label}
      </Text>
      <StatusMark status={info.status} />
    </View>
  );
}

function StripButton({
  label,
  onPress,
  disabled = false,
  selected = false,
  children,
  testID,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  selected?: boolean;
  children: React.ReactNode;
  testID: string;
}) {
  const terminal = useLook() === "terminal";
  const [hovered, setHovered] = useState(false);
  const hoverIn = useCallback(() => setHovered(true), []);
  const hoverOut = useCallback(() => setHovered(false), []);
  return (
    <PressHighlight
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      onHoverIn={hoverIn}
      onHoverOut={hoverOut}
      style={[
        styles.button,
        terminal && styles.buttonTerminal,
        (hovered || selected) && styles.buttonLit,
        disabled && styles.buttonDisabled,
      ]}
      testID={testID}
    >
      {children}
    </PressHighlight>
  );
}

/** Every open tab, with a filter, for when the strip shows only some of them. */
function TabListItem({
  option,
  status,
  selected,
  active,
  onPress,
}: {
  option: ComboboxOption;
  status: ShellTabStatus;
  selected: boolean;
  active: boolean;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const mark = useMemo(
    () => (
      <View style={styles.listMark}>
        <StatusMark status={status} />
      </View>
    ),
    [status],
  );
  return (
    <ComboboxItem
      label={option.label}
      accessibilityLabel={status ? `${option.label}, ${t(STATUS_KEYS[status])}` : option.label}
      leadingSlot={mark}
      selected={selected}
      active={active}
      onPress={onPress}
    />
  );
}

function TabListButton({
  options,
  statuses,
  activeId,
}: {
  options: ComboboxOption[];
  statuses: ReadonlyMap<string, ShellTabStatus>;
  activeId: string;
}) {
  const { t } = useTranslation();
  const terminal = useLook() === "terminal";
  const anchor = useRef<View>(null);
  const [open, setOpen] = useState(false);
  const toggle = useCallback(() => setOpen((value) => !value), []);
  const select = useCallback((id: string) => {
    setOpen(false);
    showTab(id);
  }, []);
  const renderOption = useCallback<NonNullable<ComboboxProps["renderOption"]>>(
    ({ option, selected, active, onPress }) => (
      <TabListItem
        option={option}
        status={statuses.get(option.id) ?? null}
        selected={selected}
        active={active}
        onPress={onPress}
      />
    ),
    [statuses],
  );
  return (
    <View ref={anchor} collapsable={false}>
      <StripButton
        label={t("tabs.list", { count: options.length })}
        onPress={toggle}
        selected={open}
        testID="shell-tab-list"
      >
        {terminal ? null : <ThemedList size={16} />}
        <Text style={styles.count}>
          {terminal ? t("tabs.openCount", { count: options.length }) : options.length}
        </Text>
      </StripButton>
      <Combobox
        options={options}
        value={activeId}
        onSelect={select}
        renderOption={renderOption}
        searchable
        searchPlaceholder={t("tabs.filter")}
        emptyText={t("tabs.noMatch")}
        title={t("tabs.open")}
        open={open}
        onOpenChange={setOpen}
        desktopPlacement="bottom-start"
        desktopMinWidth={300}
        anchorRef={anchor}
      />
    </View>
  );
}

interface StripItem extends ResolvedWorkspaceDesktopTabRowItem {
  shellTab: ShellTab;
  info: ShellTabInfo;
  position: number;
}

function useStripItems(
  tabs: readonly ShellTab[],
  shownIds: readonly string[],
  focusedId: string | null,
) {
  const { t } = useTranslation();
  const infos = useShellTabInfos(tabs);
  const [closeHovered, setCloseHovered] = useState<string | null>(null);
  const items = useMemo(
    () =>
      tabs.map((shellTab, index): StripItem => {
        const info = infos[index] ?? NO_INFO;
        const isDraft = shellTab.target.kind === "draft";
        const label = info.title ?? t(isDraft ? "tabs.newChat" : "tabs.untitled");
        const target: WorkspaceTabDescriptor["target"] =
          shellTab.target.kind === "agent"
            ? { kind: "agent", agentId: shellTab.target.agentId }
            : { kind: "draft", draftId: shellTab.target.draftId };
        return {
          shellTab,
          info,
          position: index + 1,
          serverId: shellTab.serverId,
          workspaceId: info.workspaceId ?? "",
          tab: { key: shellTab.id, tabId: shellTab.id, kind: target.kind, target },
          isActive: shownIds.includes(shellTab.id),
          isFocused: shellTab.id === focusedId,
          isCloseHovered: closeHovered === shellTab.id,
          isClosingTab: false,
          presentation: {
            key: shellTab.id,
            kind: target.kind,
            label,
            subtitle: "",
            tooltip: label,
            modified: false,
            showCloseButton: true,
            titleState: "ready",
            icon: ThemedChat,
            statusBucket: null,
          },
        };
      }),
    [closeHovered, focusedId, infos, shownIds, t, tabs],
  );
  return { items, setCloseHovered };
}

/** The row hands back the items it was given, so this only recovers their own type. */
function asStripItem(item: ResolvedWorkspaceDesktopTabRowItem): StripItem {
  return item as StripItem;
}

function closeTab(id: string) {
  closeShellTabs([id]);
}

function reorder(tabs: WorkspaceTabDescriptor[]) {
  useShellTabsStore.getState().update((layout) =>
    reorderTabs(
      layout,
      tabs.map((tab) => tab.tabId),
    ),
  );
}

function useTabMenu() {
  const { t } = useTranslation();
  const lookPerTab = useSettings((settings) => settings.lookPerTab);
  const actions = useShellTabActions();
  const appLook = useLook();
  return useCallback(
    ({ shellTab, info }: StripItem): WorkspaceTabMenuEntry[] => {
      const { id } = shellTab;
      const lookOf = (tab: ShellTab) => (lookPerTab && tab.look) || appLook;
      const ctrl = t("tabs.keys.ctrl");
      const item = (
        key: string,
        label: string,
        icon: Extract<WorkspaceTabMenuEntry, { kind: "item" }>["icon"],
        onSelect: () => void,
        extra: { keys?: readonly string[]; tooltip?: string; disabled?: boolean } = {},
      ): WorkspaceTabMenuEntry => ({
        kind: "item",
        key,
        label: t(label),
        icon,
        onSelect,
        testID: `shell-tab-menu-${key}`,
        ...extra,
      });
      const agent =
        shellTab.target.kind === "agent"
          ? useSessionStore
              .getState()
              .sessions[shellTab.serverId]?.agents.get(shellTab.target.agentId)
          : null;
      const beside = item("beside", "tabs.menu.beside", "split", () => openBeside(id), {
        keys: [ctrl, "\\"],
      });
      const pin = item("pin", shellTab.pinned ? "tabs.menu.unpin" : "tabs.menu.pin", "pin", () =>
        actions.togglePin(id),
      );
      const own = agent
        ? [
            item("rename", "tabs.menu.rename", "pencil", () => actions.rename(id), {
              keys: ["F2"],
            }),
            pin,
            item("duplicate", "tabs.menu.duplicate", "duplicate", () =>
              actions.duplicate(shellTab),
            ),
            beside,
            item("move", "tabs.menu.move", "folder", () => actions.moveToProject(shellTab), {
              tooltip: t("tabs.menu.moveHint"),
            }),
            // The Terminal look has no header above the chat to hold this button.
            ...(isChatAgent(agent.labels) && !info.archived && lookOf(shellTab) === "terminal"
              ? [item("job", "chats.makeJob", "blank", () => actions.makeJob(shellTab))]
              : []),
            ...(agent.capabilities.supportsOpenInTerminal && !info.archived
              ? [
                  item(
                    "terminal",
                    "tabs.menu.terminal",
                    "terminal",
                    () => actions.openInTerminal(shellTab),
                    {
                      tooltip: t("tabs.menu.terminalHint", {
                        command: `\nclaude --resume ${agent.persistence?.sessionId ?? ""}`,
                      }),
                    },
                  ),
                ]
              : []),
          ]
        : [pin, beside];
      return [
        ...own,
        ...(lookPerTab
          ? [
              { kind: "separator" as const, key: "look-separator" },
              ...TAB_LOOKS.map(({ look, label }) =>
                item(
                  `look-${look ?? "app"}`,
                  label,
                  (shellTab.look ?? null) === look ? "check" : "blank",
                  () => pickTabLook(id, look),
                ),
              ),
            ]
          : []),
        { kind: "separator", key: "close-separator" },
        item("close", "tabs.menu.close", "x", () => closeTab(id), { keys: [ctrl, "W"] }),
        item("close-others", "tabs.menu.closeOthers", "blank", () => actions.closeOthers(id)),
        item("close-right", "tabs.menu.closeRight", "blank", () => actions.closeRight(id)),
      ];
    },
    [actions, appLook, lookPerTab, t],
  );
}

/**
 * The strip of open chats and jobs, from any project. It is the workspace's own tab row, with the
 * boards' tabs drawn inside it.
 */
export function ShellTabStrip({
  shownIds,
  focusedId,
}: {
  /** The tabs on screen: one, or both sides of a split. */
  shownIds: readonly string[];
  focusedId: string | null;
}) {
  const { t } = useTranslation();
  const tabs = useShellTabsStore((state) => state.layout.tabs);
  const isSplit = useShellTabsStore((state) => state.layout.split !== null);
  const terminal = useLook() === "terminal";
  const renamingId = useShellTabsStore((state) => state.renamingId);
  const newChat = useNewChat();
  const actions = useShellTabActions();
  const buildMenu = useTabMenu();
  const { items, setCloseHovered } = useStripItems(tabs, shownIds, focusedId);
  const options = useMemo<ComboboxOption[]>(
    () =>
      items.map((item) => ({
        id: item.shellTab.id,
        label: item.presentation.label,
      })),
    [items],
  );
  const statuses = useMemo(
    () => new Map(items.map((item) => [item.shellTab.id, item.info.status])),
    [items],
  );
  const startRename = useCallback(
    (id: string) => {
      const tab = tabs.find((entry) => entry.id === id);
      if (tab?.target.kind === "agent") actions.rename(id);
    },
    [actions, tabs],
  );
  const strip = useMemo<WorkspaceTabStrip>(
    () => ({
      metrics: terminal ? TERMINAL_METRICS : METRICS,
      dense: terminal,
      actionsWidth: terminal ? TERMINAL_ACTIONS_WIDTH : ACTIONS_WIDTH,
      fixedTabWidth: (item) => {
        const { shellTab } = asStripItem(item);
        if (shellTab.id === renamingId) return METRICS.maxTabWidth;
        return shellTab.pinned ? PINNED_WIDTH : null;
      },
      menuEntries: (item) => buildMenu(asStripItem(item)),
      renderTab: (item, state) => {
        const { shellTab, info, presentation, position } = asStripItem(item);
        return (
          <TabContent
            position={position}
            tab={shellTab}
            info={info}
            label={presentation.label}
            highlighted={state.highlighted}
            showsClose={state.showsClose}
            editing={renamingId === shellTab.id}
          />
        );
      },
      editingTabId: renamingId,
      onDoublePress: startRename,
      tabListLabel: t("tabs.open"),
      tabAccessibilityLabel: (item) => {
        const { info, presentation } = asStripItem(item);
        return info.status
          ? `${presentation.label}, ${t(STATUS_KEYS[info.status])}`
          : presentation.label;
      },
      newTabButton: (
        <StripButton label={t("tabs.newChat")} onPress={newChat} testID="shell-tab-new">
          <ThemedPlus size={16} />
        </StripButton>
      ),
      trailing: (
        <View style={styles.trailing}>
          <StripButton
            label={t(isSplit ? "tabs.endSplit" : "tabs.split")}
            onPress={toggleSplit}
            disabled={!isSplit && (tabs.length < 2 || !focusedId)}
            selected={isSplit}
            testID="shell-tab-split"
          >
            <ThemedColumns size={16} />
          </StripButton>
          <TabListButton options={options} statuses={statuses} activeId={focusedId ?? ""} />
        </View>
      ),
    }),
    [
      buildMenu,
      focusedId,
      isSplit,
      newChat,
      options,
      renamingId,
      startRename,
      t,
      tabs.length,
      terminal,
      statuses,
    ],
  );
  return (
    <View style={[styles.strip, terminal && styles.stripTerminal]}>
      <ResolvedWorkspaceDesktopTabsRow
        strip={strip}
        tabs={items}
        ownsKeyboardShortcuts={false}
        normalizedServerId=""
        normalizedWorkspaceId=""
        setHoveredCloseTabKey={setCloseHovered}
        onNavigateTab={showTab}
        onCloseTab={closeTab}
        onCopyResumeCommand={noop}
        onCopyAgentId={noop}
        onCopyTerminalId={noop}
        onCopyFilePath={noop}
        onReloadAgent={noop}
        onRenameTab={noop}
        onCloseTabsToLeft={noop}
        onCloseTabsToRight={noop}
        onCloseOtherTabs={noop}
        onCreateNewTab={newChat}
        onReorderTabs={reorder}
        focusModeEnabled={false}
        onExitFocusMode={noop}
      />
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  listMark: {
    width: 12,
    alignItems: "center",
  },
  strip: {
    height: 50,
    flexShrink: 0,
  },
  stripTerminal: {
    height: 30,
  },
  number: {
    minWidth: 8,
    fontSize: 12 * theme.textScale,
    color: theme.colors.foregroundExtraMuted,
  },
  workingGlyph: {
    fontSize: 12 * theme.textScale,
    color: theme.colors.accent,
  },
  buttonTerminal: {
    height: 26,
    minWidth: 26,
  },
  content: {
    flex: 1,
    minWidth: 0,
    height: "100%",
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  contentWithClose: {
    paddingRight: 22,
  },
  contentEditing: {
    marginHorizontal: -9,
    paddingHorizontal: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.accent,
  },
  contentPinned: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  pinnedMark: {
    position: "absolute",
    top: 3,
    right: -4,
  },
  badge: {
    width: 18,
    height: 18,
    flexShrink: 0,
    borderRadius: 4,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.colors.surfaceCardHover,
  },
  badgeText: {
    fontSize: 9 * theme.textScale,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  label: {
    flex: 1,
    minWidth: 0,
    fontSize: 13 * theme.textScale,
    color: theme.colors.foregroundSecondary,
  },
  labelActive: {
    fontWeight: WEIGHT_MEDIUM,
    color: theme.colors.foreground,
  },
  renameInput: {
    flex: 1,
    minWidth: 0,
    padding: 0,
    fontSize: 13 * theme.textScale,
    color: theme.colors.foreground,
    outlineWidth: 0,
  },
  trailing: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  button: {
    height: 32,
    minWidth: 32,
    paddingHorizontal: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    borderRadius: 8,
  },
  buttonLit: {
    backgroundColor: theme.colors.surfaceCardHover,
  },
  buttonDisabled: {
    opacity: 0.4,
  },
  count: {
    fontSize: 12.5 * theme.textScale,
    color: theme.colors.foregroundSecondary,
    fontVariant: ["tabular-nums"],
  },
}));
