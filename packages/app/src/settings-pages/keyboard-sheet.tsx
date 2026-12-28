import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { AdaptiveModalSheet } from "@/components/adaptive-modal-sheet";
import { PressHighlight } from "@/components/ui/press-highlight";
import { useKeyboardShortcutOverrides } from "@/hooks/use-keyboard-shortcut-overrides";
import { useOverlayRegistration, usesDesktopBindings } from "@/keyboard";
import { getBindingIdForAction, resolveShortcutKeysForAction } from "@/keyboard/keyboard-shortcuts";
import { heldModifiersFromEvent, keyboardEventToComboString } from "@/keyboard/shortcut-string";
import { useKeyboardShortcutsStore } from "@/stores/keyboard-shortcuts-store";
import { CODE_SURFACE_DATASET } from "@/styles/code-surface";
import { getShortcutOs } from "@/utils/shortcut-platform";

/** By their help ids in the shortcut registry. */
const SHORTCUT_ROWS: ReadonlyArray<{ id: string; label: string }> = [
  { id: "toggle-command-center", label: "settingsPages.keys.search" },
  { id: "workspace-tab-new", label: "tabs.newChat" },
  { id: "workspace-tab-close-current", label: "tabs.menu.close" },
  { id: "workspace-tab-next", label: "settingsPages.keys.nextTab" },
  { id: "workspace-tab-rename", label: "tabs.menu.rename" },
  { id: "workspace-tab-reopen", label: "settingsPages.keys.reopenTab" },
  { id: "cycle-look", label: "settingsPages.keys.nextLook" },
  { id: "ganger-plan", label: "settingsPages.keys.plan" },
  { id: "ganger-template-new", label: "settingsPages.keys.template" },
  { id: "ganger-question-next", label: "settingsPages.keys.question" },
  { id: "ganger-review-approve", label: "settingsPages.keys.approve" },
  { id: "ganger-review-send-back", label: "settingsPages.keys.sendBack" },
  { id: "ganger-go-board", label: "settingsPages.keys.board" },
  { id: "ganger-go-jobs", label: "settingsPages.keys.jobs" },
  { id: "ganger-job-stop", label: "settingsPages.keys.stop" },
];

const CAPTURE_LAYER = 1000;

/** How a key reads on its keycap: "Ctrl", "Shift", "Enter", "K". */
export function keycapLabel(key: string, isMac: boolean): string {
  switch (key) {
    case "mod":
      return isMac ? "⌘" : "Ctrl";
    case "ctrl":
      return isMac ? "⌃" : "Ctrl";
    case "alt":
      return isMac ? "⌥" : "Alt";
    case "shift":
      return "Shift";
    case "meta":
      return "⌘";
    default:
      return key.length === 1 ? key.toUpperCase() : key;
  }
}

/** Every shortcut a person may want to move, behind Change on the Appearance page. */
export function KeyboardSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const { overrides, setOverride } = useKeyboardShortcutOverrides();
  const setCapturingShortcut = useKeyboardShortcutsStore((state) => state.setCapturingShortcut);
  const [capturing, setCapturing] = useState<string | null>(null);
  const [held, setHeld] = useState<string | null>(null);
  const isMac = getShortcutOs() === "mac";
  const platform = useMemo(() => ({ isMac, usesDesktopBindings }), [isMac]);

  const stop = useCallback(() => {
    setCapturing(null);
    setHeld(null);
    setCapturingShortcut(false);
  }, [setCapturingShortcut]);
  const start = useCallback(
    (bindingId: string) => {
      setCapturing(bindingId);
      setHeld(null);
      setCapturingShortcut(true);
    },
    [setCapturingShortcut],
  );
  useEffect(() => () => setCapturingShortcut(false), [setCapturingShortcut]);

  useOverlayRegistration({
    active: capturing !== null,
    // Above the sheet, whose own Escape would close it.
    layer: CAPTURE_LAYER,
    keys: [],
    manageFocus: false,
    onKeyDown(event) {
      if (capturing === null) return false;
      event.preventDefault();
      if (event.code === "Escape" && heldModifiersFromEvent(event) === null) {
        stop();
        return true;
      }
      const combo = keyboardEventToComboString(event);
      if (combo === null) {
        setHeld(heldModifiersFromEvent(event));
        return true;
      }
      void setOverride(capturing, combo);
      stop();
      return true;
    },
  });

  const header = useMemo(
    () => ({
      title: t("settingsPages.keys.title"),
      subtitle: capturing ? t("settingsPages.keys.capturing") : t("settingsPages.keys.hint"),
    }),
    [capturing, t],
  );
  const close = useCallback(() => {
    stop();
    onClose();
  }, [onClose, stop]);

  return (
    <AdaptiveModalSheet header={header} visible={visible} onClose={close} testID="keyboard-sheet">
      <View>
        {SHORTCUT_ROWS.map((row) => {
          const bindingId = getBindingIdForAction(row.id, platform);
          const keys = resolveShortcutKeysForAction(row.id, overrides, platform);
          return (
            <ShortcutRow
              key={row.id}
              label={t(row.label)}
              bindingId={bindingId}
              keys={capturing === bindingId ? null : (keys?.[0] ?? null)}
              capturing={capturing !== null && capturing === bindingId}
              held={held}
              isMac={isMac}
              onPress={start}
            />
          );
        })}
      </View>
    </AdaptiveModalSheet>
  );
}

function ShortcutRow({
  label,
  bindingId,
  keys,
  capturing,
  held,
  isMac,
  onPress,
}: {
  label: string;
  bindingId: string | null;
  keys: string[] | null;
  capturing: boolean;
  held: string | null;
  isMac: boolean;
  onPress: (bindingId: string) => void;
}) {
  const { t } = useTranslation();
  const handlePress = useCallback(() => {
    if (bindingId) onPress(bindingId);
  }, [bindingId, onPress]);
  const style = useCallback(
    ({ hovered }: { hovered?: boolean }) => [
      styles.row,
      hovered || capturing ? styles.rowHovered : null,
    ],
    [capturing],
  );
  let right: React.ReactNode;
  if (capturing) {
    right = (
      <Text style={styles.prompt} numberOfLines={1}>
        {held ?? t("settingsPages.keys.pressKeys")}
      </Text>
    );
  } else if (keys) {
    right = (
      <View style={styles.keys}>
        {keys.map((key) => (
          <View key={key} style={styles.keycap}>
            <Text style={styles.keycapLabel} dataSet={CODE_SURFACE_DATASET}>
              {keycapLabel(key, isMac)}
            </Text>
          </View>
        ))}
      </View>
    );
  } else {
    right = <Text style={styles.prompt}>{t("settingsPages.keys.none")}</Text>;
  }
  return (
    <PressHighlight
      onPress={handlePress}
      disabled={!bindingId}
      accessibilityRole="button"
      accessibilityLabel={t("settingsPages.keys.change", { action: label })}
      style={style}
      testID={bindingId ? `keyboard-row-${bindingId}` : undefined}
    >
      <Text style={styles.rowLabel} numberOfLines={1}>
        {label}
      </Text>
      {right}
    </PressHighlight>
  );
}

const styles = StyleSheet.create((theme) => ({
  row: {
    height: 40,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingHorizontal: 8,
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
  },
  rowHovered: {
    backgroundColor: theme.colors.surfaceCardHover,
  },
  rowLabel: {
    flexShrink: 1,
    color: theme.colors.foreground,
    fontSize: 13 * theme.textScale,
  },
  keys: {
    flexDirection: "row",
    gap: 4,
  },
  keycap: {
    height: 20,
    paddingHorizontal: 6,
    borderRadius: 5,
    borderWidth: 1,
    borderColor: theme.colors.border,
    justifyContent: "center",
  },
  keycapLabel: {
    color: theme.colors.foregroundMuted,
    fontSize: 11 * theme.textScale,
    fontFamily: theme.fontFamily.mono,
  },
  prompt: {
    color: theme.colors.foregroundSecondary,
    fontSize: 12.5 * theme.textScale,
  },
}));
