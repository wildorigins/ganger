import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Text, useColorScheme, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import {
  fontSizesFor,
  pickTerminalColors,
  terminalColorsFor,
  TEXT_SIZES,
  textSizeOf,
  type TextSize,
} from "@/appearance/look";
import { useContributedThemes } from "@/appearance/provider";
import { useMonospacedFonts } from "@/appearance/use-monospaced-fonts";
import { PressHighlight } from "@/components/ui/press-highlight";
import { Switch } from "@/components/ui/switch";
import {
  ChoiceGroup,
  LinkButton,
  PageColumn,
  PageColumns,
  PageHeading,
  PagePanel,
  SelectBox,
  SettingRow,
} from "@/connections/page-parts";
import {
  useAppSettings,
  type AppSettings,
  type Look,
  type TerminalCursor,
  type TerminalToolOutput,
} from "@/hooks/use-settings";
import { KeyboardSheet } from "@/settings-pages/keyboard-sheet";
import { LookCards } from "@/settings-pages/look-cards";
import {
  TERMINAL_COLORS,
  TERMINAL_PALETTES,
  type TerminalColors,
} from "@/styles/terminal-palettes";

type ThemeChoice = "auto" | "light" | "dark";
type Update = (updates: Partial<AppSettings>) => void;

const BUNDLED_FONT = "JetBrains Mono";

/** Settings > Appearance and keys, board 19.32. */
export function AppearancePage(_props: { serverId: string }) {
  const { t } = useTranslation();
  const { settings, updateSettings } = useAppSettings();
  const { selected } = useContributedThemes();
  const system = useColorScheme() === "light" ? "light" : "dark";
  const contributed = selected?.theme.colorScheme ?? null;
  const colors = terminalColorsFor(settings, system, contributed);
  const update = useCallback<Update>((updates) => void updateSettings(updates), [updateSettings]);
  const pickLook = useCallback((look: Look) => update({ look }), [update]);
  const pickColors = useCallback(
    (next: TerminalColors) => update(pickTerminalColors(next, settings.theme, system, contributed)),
    [contributed, settings.theme, system, update],
  );
  return (
    <View style={styles.page} testID="appearance-page">
      <PageHeading
        title={t("shell.settingsNav.appearance")}
        subtitle={t("shell.pages.appearanceSubtitle")}
      />
      <LookCards
        value={settings.look}
        palette={TERMINAL_PALETTES[colors]}
        font={settings.terminalFont}
        onPick={pickLook}
      />
      <PageColumns>
        <PageColumn flex={1.25}>
          <TerminalPanel
            settings={settings}
            colors={colors}
            onPickColors={pickColors}
            update={update}
          />
        </PageColumn>
        <PageColumn>
          <EverywherePanel settings={settings} update={update} />
        </PageColumn>
      </PageColumns>
    </View>
  );
}

const COLOR_NAMES = {
  night: "settingsPages.look.night",
  phosphor: "settingsPages.look.phosphor",
  paper: "settingsPages.look.paper",
} as const satisfies Record<TerminalColors, string>;

function Swatch({
  colors,
  selected,
  onPick,
}: {
  colors: TerminalColors;
  selected: boolean;
  onPick: (colors: TerminalColors) => void;
}) {
  const { t } = useTranslation();
  const press = useCallback(() => onPick(colors), [colors, onPick]);
  const state = useMemo(() => ({ checked: selected }), [selected]);
  const { window, accent, agent, green } = TERMINAL_PALETTES[colors];
  const paints = useMemo(
    () => [window, accent, agent, green].map((color) => ({ backgroundColor: color })),
    [accent, agent, green, window],
  );
  return (
    <PressHighlight
      accessibilityRole="radio"
      accessibilityState={state}
      accessibilityLabel={t(COLOR_NAMES[colors])}
      onPress={press}
      style={styles.swatch}
      testID={`terminal-colors-${colors}`}
    >
      <View style={[styles.swatchBox, selected ? styles.swatchBoxSelected : null]}>
        {paints.map((paint) => (
          <View key={paint.backgroundColor} style={[styles.swatchColor, paint]} />
        ))}
      </View>
      <Text style={selected ? styles.swatchLabelSelected : styles.swatchLabel}>
        {t(COLOR_NAMES[colors])}
      </Text>
    </PressHighlight>
  );
}

function TerminalPanel({
  settings,
  colors,
  onPickColors,
  update,
}: {
  settings: AppSettings;
  colors: TerminalColors;
  onPickColors: (colors: TerminalColors) => void;
  update: Update;
}) {
  const { t } = useTranslation();
  const installed = useMonospacedFonts();
  const font = settings.terminalFont || BUNDLED_FONT;
  const fontOptions = useMemo(
    () =>
      [...new Set([BUNDLED_FONT, ...installed, font])].map((name) => ({
        value: name,
        label: name,
      })),
    [font, installed],
  );
  const cursorOptions = useMemo(
    () => [
      { value: "block" as const, label: t("settingsPages.look.block") },
      { value: "bar" as const, label: t("settingsPages.look.bar") },
      { value: "underline" as const, label: t("settingsPages.look.underline") },
    ],
    [t],
  );
  const outputOptions = useMemo(
    () => [
      { value: "folded" as const, label: t("settingsPages.look.folded") },
      { value: "full" as const, label: t("settingsPages.look.full") },
    ],
    [t],
  );
  const pickFont = useCallback(
    (name: string) => update({ terminalFont: name === BUNDLED_FONT ? "" : name }),
    [update],
  );
  const pickCursor = useCallback(
    (terminalCursor: TerminalCursor) => update({ terminalCursor }),
    [update],
  );
  const pickOutput = useCallback(
    (terminalToolOutput: TerminalToolOutput) => update({ terminalToolOutput }),
    [update],
  );
  const setStatusLine = useCallback(
    (terminalStatusLine: boolean) => update({ terminalStatusLine }),
    [update],
  );
  return (
    <PagePanel outlined title={t("settingsPages.look.terminalTitle")} headerStyle={styles.header}>
      <SettingRow first label={t("settingsPages.look.colors")}>
        <View style={styles.swatches} accessibilityRole="radiogroup">
          {TERMINAL_COLORS.map((name) => (
            <Swatch key={name} colors={name} selected={name === colors} onPick={onPickColors} />
          ))}
        </View>
      </SettingRow>
      <SettingRow
        first={false}
        label={t("settingsPages.look.font")}
        hint={t("settingsPages.look.fontHint")}
      >
        <SelectBox
          value={font}
          options={fontOptions}
          onChange={pickFont}
          width={200}
          title={t("settingsPages.look.font")}
          testID="terminal-font"
        />
      </SettingRow>
      <SettingRow first={false} label={t("settingsPages.look.cursor")}>
        <ChoiceGroup
          options={cursorOptions}
          value={settings.terminalCursor}
          onChange={pickCursor}
          style={styles.wideChoices}
          testID="terminal-cursor"
        />
      </SettingRow>
      <SettingRow
        first={false}
        label={t("settingsPages.look.toolOutput")}
        hint={t("settingsPages.look.toolOutputHint")}
      >
        <ChoiceGroup
          options={outputOptions}
          value={settings.terminalToolOutput}
          onChange={pickOutput}
          style={styles.choices}
          testID="terminal-output"
        />
      </SettingRow>
      <SettingRow
        first={false}
        label={t("settingsPages.look.statusLine")}
        hint={t("settingsPages.look.statusLineHint")}
      >
        <Switch
          value={settings.terminalStatusLine}
          onValueChange={setStatusLine}
          accessibilityLabel={t("settingsPages.look.statusLine")}
          testID="terminal-status-line"
        />
      </SettingRow>
    </PagePanel>
  );
}

const TEXT_SIZE_NAMES = {
  small: "settingsPages.look.small",
  normal: "settingsPages.look.normal",
  large: "settingsPages.look.large",
} as const satisfies Record<TextSize, string>;

function EverywherePanel({ settings, update }: { settings: AppSettings; update: Update }) {
  const { t } = useTranslation();
  const [showsKeys, setShowsKeys] = useState(false);
  const openKeys = useCallback(() => setShowsKeys(true), []);
  const closeKeys = useCallback(() => setShowsKeys(false), []);
  const themeOptions = useMemo(
    () => [
      { value: "auto" as const, label: t("settingsPages.look.followWildOs") },
      { value: "light" as const, label: t("settingsPages.look.light") },
      { value: "dark" as const, label: t("settingsPages.look.dark") },
    ],
    [t],
  );
  const sizeOptions = useMemo(
    () => TEXT_SIZES.map((size) => ({ value: size, label: t(TEXT_SIZE_NAMES[size]) })),
    [t],
  );
  const theme: ThemeChoice | null =
    settings.theme === "auto" || settings.theme === "light" || settings.theme === "dark"
      ? settings.theme
      : null;
  const pickTheme = useCallback((next: ThemeChoice) => update({ theme: next }), [update]);
  const pickSize = useCallback((size: TextSize) => update(fontSizesFor(size)), [update]);
  const setLookPerTab = useCallback((lookPerTab: boolean) => update({ lookPerTab }), [update]);
  return (
    <PagePanel outlined title={t("settingsPages.look.everywhere")} headerStyle={styles.header}>
      <SettingRow first label={t("settingsPages.look.theme")} testID="look-theme">
        <ChoiceGroup
          options={themeOptions}
          value={theme}
          onChange={pickTheme}
          style={styles.themeChoices}
          testID="look-theme-choice"
        />
      </SettingRow>
      <SettingRow first={false} label={t("settingsPages.look.textSize")}>
        <ChoiceGroup
          options={sizeOptions}
          value={textSizeOf(settings)}
          onChange={pickSize}
          style={styles.wideChoices}
          testID="look-text-size"
        />
      </SettingRow>
      <SettingRow
        first={false}
        label={t("settingsPages.look.perTab")}
        hint={t("settingsPages.look.perTabHint")}
      >
        <Switch
          value={settings.lookPerTab}
          onValueChange={setLookPerTab}
          accessibilityLabel={t("settingsPages.look.perTab")}
          testID="look-per-tab"
        />
      </SettingRow>
      <SettingRow
        first={false}
        label={t("settingsPages.look.keys")}
        hint={t("settingsPages.look.keysHint")}
      >
        <LinkButton
          label={t("settingsPages.look.change")}
          onPress={openKeys}
          testID="keyboard-change"
        />
      </SettingRow>
      <KeyboardSheet visible={showsKeys} onClose={closeKeys} />
    </PagePanel>
  );
}

const styles = StyleSheet.create((theme) => ({
  page: {
    gap: 16,
  },
  header: {
    paddingBottom: 12,
  },
  themeChoices: {
    width: 304,
  },
  wideChoices: {
    width: 244,
  },
  choices: {
    width: 204,
  },
  swatches: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 14,
  },
  swatch: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  swatchBox: {
    flexDirection: "row",
    gap: 3,
    padding: 4,
    borderRadius: 7,
    outlineWidth: 1,
    outlineStyle: "solid",
    outlineColor: theme.colors.borderDialog,
  },
  swatchBoxSelected: {
    outlineWidth: 2,
    outlineColor: theme.colors.accent,
  },
  swatchColor: {
    width: 14,
    height: 14,
    borderRadius: 3,
  },
  swatchLabel: {
    fontSize: 12.5 * theme.textScale,
    color: theme.colors.foregroundSecondary,
  },
  swatchLabelSelected: {
    fontSize: 12.5 * theme.textScale,
    color: theme.colors.foreground,
  },
}));
