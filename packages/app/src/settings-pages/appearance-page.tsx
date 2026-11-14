import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { PressHighlight } from "@/components/ui/press-highlight";
import {
  ChoiceGroup,
  PageColumn,
  PageColumns,
  PageHeading,
  PagePanel,
  SelectBox,
  SettingRow,
} from "@/connections/page-parts";
import { useAppSettings } from "@/hooks/use-settings";
import type { BoardDensity } from "@/hooks/use-settings/storage";
import { useKeyboardShortcutOverrides } from "@/hooks/use-keyboard-shortcut-overrides";
import { useOverlayRegistration, usesDesktopBindings } from "@/keyboard";
import { getBindingIdForAction, resolveShortcutKeysForAction } from "@/keyboard/keyboard-shortcuts";
import { heldModifiersFromEvent, keyboardEventToComboString } from "@/keyboard/shortcut-string";
import { useKeyboardShortcutsStore } from "@/stores/keyboard-shortcuts-store";
import { CODE_SURFACE_DATASET } from "@/styles/code-surface";
import { getShortcutOs } from "@/utils/shortcut-platform";

type ThemeChoice = "auto" | "light" | "dark";

/** The rows board 19.21 lists, by their help ids in the shortcut registry. */
const SHORTCUT_ROWS: ReadonlyArray<{ id: string; label: string }> = [
  { id: "toggle-command-center", label: "settingsPages.keys.search" },
  { id: "ganger-plan", label: "settingsPages.keys.plan" },
  { id: "ganger-template-new", label: "settingsPages.keys.template" },
  { id: "ganger-question-next", label: "settingsPages.keys.question" },
  { id: "ganger-review-approve", label: "settingsPages.keys.approve" },
  { id: "ganger-review-send-back", label: "settingsPages.keys.sendBack" },
  { id: "ganger-go-board", label: "settingsPages.keys.board" },
  { id: "ganger-go-jobs", label: "settingsPages.keys.jobs" },
  { id: "ganger-job-stop", label: "settingsPages.keys.stop" },
];

const CODE_FONT_SIZES = [10, 11, 12, 13, 14, 15, 16];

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

/** Settings > Appearance and keys, board 19.21. */
export function AppearancePage(_props: { serverId: string }) {
  const { t } = useTranslation();
  return (
    <View style={styles.page} testID="appearance-page">
      <PageHeading
        title={t("shell.settingsNav.appearance")}
        subtitle={t("shell.pages.appearanceSubtitle")}
      />
      <PageColumns>
        <PageColumn>
          <LookCard />
        </PageColumn>
        <PageColumn>
          <KeyboardCard />
        </PageColumn>
      </PageColumns>
    </View>
  );
}

function LookCard() {
  const { t } = useTranslation();
  const { settings, updateSettings } = useAppSettings();
  const themeOptions = useMemo(
    () => [
      { value: "auto" as const, label: t("settingsPages.look.followWildOs") },
      { value: "light" as const, label: t("settingsPages.look.light") },
      { value: "dark" as const, label: t("settingsPages.look.dark") },
    ],
    [t],
  );
  const densityOptions = useMemo(
    () => [
      { value: "comfortable" as const, label: t("settingsPages.look.comfortable") },
      { value: "compact" as const, label: t("settingsPages.look.compact") },
    ],
    [t],
  );
  const fontOptions = useMemo(
    () =>
      CODE_FONT_SIZES.map((size) => ({
        value: String(size),
        label: t("settingsPages.look.px", { size }),
      })),
    [t],
  );
  const theme: ThemeChoice | null =
    settings.theme === "auto" || settings.theme === "light" || settings.theme === "dark"
      ? settings.theme
      : null;
  const handleTheme = useCallback(
    (next: ThemeChoice) => void updateSettings({ theme: next }),
    [updateSettings],
  );
  const handleDensity = useCallback(
    (next: BoardDensity) => void updateSettings({ boardDensity: next }),
    [updateSettings],
  );
  const handleFont = useCallback(
    (next: string) => void updateSettings({ codeFontSize: Number(next) }),
    [updateSettings],
  );
  return (
    <PagePanel outlined title={t("settingsPages.look.title")} headerStyle={styles.header}>
      <SettingRow first label={t("settingsPages.look.theme")} testID="look-theme">
        <ChoiceGroup
          options={themeOptions}
          value={theme}
          onChange={handleTheme}
          style={styles.themeChoices}
          testID="look-theme-choice"
        />
      </SettingRow>
      <SettingRow
        first={false}
        label={t("settingsPages.look.density")}
        hint={t("settingsPages.look.densityHint")}
        testID="look-density"
      >
        <ChoiceGroup
          options={densityOptions}
          value={settings.boardDensity}
          onChange={handleDensity}
          style={styles.densityChoices}
          testID="look-density-choice"
        />
      </SettingRow>
      <SettingRow first={false} label={t("settingsPages.look.codeFont")} testID="look-code-font">
        <SelectBox
          value={String(settings.codeFontSize)}
          label={t("settingsPages.look.px", { size: settings.codeFontSize })}
          options={fontOptions}
          onChange={handleFont}
          width={110}
          title={t("settingsPages.look.codeFont")}
          testID="look-code-font-select"
        />
      </SettingRow>
    </PagePanel>
  );
}

function KeyboardCard() {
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
    layer: 0,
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

  return (
    <PagePanel
      outlined
      title={t("settingsPages.keys.title")}
      hint={capturing ? t("settingsPages.keys.capturing") : t("settingsPages.keys.hint")}
      headerStyle={styles.header}
      testID="keyboard-card"
    >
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
    </PagePanel>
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
  page: {
    gap: 18,
  },
  header: {
    paddingBottom: 12,
  },
  themeChoices: {
    width: 300,
  },
  densityChoices: {
    width: 220,
  },
  row: {
    height: 40,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingHorizontal: 18,
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
  },
  rowHovered: {
    backgroundColor: theme.colors.surfaceCardHover,
  },
  rowLabel: {
    flexShrink: 1,
    color: theme.colors.foreground,
    fontSize: 13,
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
    fontSize: 11,
    fontFamily: theme.fontFamily.mono,
  },
  prompt: {
    color: theme.colors.foregroundSecondary,
    fontSize: 12.5,
  },
}));
