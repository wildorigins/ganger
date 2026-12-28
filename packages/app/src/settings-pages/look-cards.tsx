import { useCallback, useMemo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { terminalFontStack } from "@/appearance/apply";
import { PressHighlight } from "@/components/ui/press-highlight";
import { useIsCompactFormFactor } from "@/constants/layout";
import { LOOKS, type Look } from "@/hooks/use-settings";
import { ROUND_DATASET } from "@/styles/round";
import { CODE_SURFACE_DATASET } from "@/styles/code-surface";
import type { TerminalPalette } from "@/styles/terminal-palettes";

const LOOK_TEXT = {
  wild: { name: "settingsPages.look.wild", hint: "settingsPages.look.wildHint" },
  terminal: { name: "settingsPages.look.terminal", hint: "settingsPages.look.terminalHint" },
  chat: { name: "settingsPages.look.chat", hint: "settingsPages.look.chatHint" },
} as const satisfies Record<Look, { name: string; hint: string }>;

/** Lines of text and boxes, each as left or right, top, width and height on the board. */
function Shape({
  left,
  right,
  top,
  bottom,
  width,
  height,
  tone,
  radius = 3,
}: {
  left?: number;
  right?: number;
  top?: number;
  bottom?: number;
  width?: number;
  height: number;
  tone: "text" | "box" | "faint" | "field" | "accent";
  radius?: number;
}) {
  const style = useMemo(
    () => [
      styles.shape,
      styles[tone],
      { left, right, top, bottom, width, height, borderRadius: radius },
    ],
    [bottom, height, left, radius, right, tone, top, width],
  );
  return <View style={style} />;
}

function WildPreview() {
  return (
    <View style={styles.window}>
      <View style={styles.rail} />
      <Shape left={11} top={14} width={34} height={7} tone="text" />
      <Shape left={11} top={28} width={28} height={7} tone="text" />
      <Shape left={11} top={42} width={30} height={7} tone="text" />
      <Shape left={66} top={14} width={60} height={16} tone="box" />
      <Shape left={132} top={14} width={54} height={16} tone="faint" />
      <Shape right={14} top={44} width={110} height={22} tone="box" radius={8} />
      <Shape left={70} top={74} width={150} height={7} tone="text" />
      <Shape left={70} top={87} width={120} height={7} tone="text" />
      <Shape left={70} top={101} width={160} height={12} tone="faint" />
      <Shape left={66} right={14} bottom={10} height={20} tone="field" radius={7} />
      <Shape right={18} bottom={14} width={12} height={12} tone="accent" radius={6} />
    </View>
  );
}

function ChatPreview() {
  return (
    <View style={styles.window}>
      <Shape left={10} top={10} width={54} height={14} tone="box" />
      <Shape left={70} top={10} width={54} height={14} tone="faint" />
      <View style={styles.previewTitle}>
        <View style={styles.previewTitleBar} />
      </View>
      <Shape right={52} top={52} width={96} height={20} tone="box" radius={8} />
      <Shape left={52} top={80} width={170} height={7} tone="text" />
      <Shape left={52} top={92} width={150} height={7} tone="text" />
      <Shape left={52} top={104} width={120} height={7} tone="text" />
      <Shape left={48} right={48} bottom={10} height={22} tone="field" radius={9} />
    </View>
  );
}

/** A few lines of a chat in the Terminal look's own colours and font. */
function TerminalPreview({ palette, font }: { palette: TerminalPalette; font: string }) {
  const paint = useMemo(() => {
    const text = (color: string) => ({
      color,
      fontFamily: terminalFontStack(font),
      fontSize: 9,
      lineHeight: 14,
    });
    return {
      window: [styles.window, { backgroundColor: palette.window }],
      bar: [styles.terminalBar, { backgroundColor: palette.bars, borderBottomColor: palette.line }],
      activeTab: [text(palette.text), styles.terminalTab, { borderBottomColor: palette.accent }],
      bold: [text(palette.text), styles.bold],
      cursor: [styles.terminalCursor, { backgroundColor: palette.accent }],
      text: text(palette.text),
      muted: text(palette.muted),
      faint: text(palette.faint),
      accent: text(palette.accent),
      agent: text(palette.agent),
      green: text(palette.green),
      red: text(palette.red),
    };
  }, [font, palette]);
  return (
    <View style={paint.window} dataSet={CODE_SURFACE_DATASET}>
      <View style={paint.bar}>
        <Text style={paint.muted}>1 scratch</Text>
        <Text style={paint.activeTab}>2 checkout</Text>
        <Text style={paint.muted}>
          3 node-22 <Text style={paint.red}>●</Text>
        </Text>
      </View>
      <View style={styles.terminalLines}>
        <Text style={paint.text}>
          <Text style={paint.accent}>❯</Text> why is checkout slow?
        </Text>
        <Text style={paint.text}>
          <Text style={paint.agent}>●</Text> Looking first, changing nothing.
        </Text>
        <Text style={paint.text}>
          <Text style={paint.green}>●</Text> <Text style={paint.bold}>Bash</Text>(npm run bench)
        </Text>
        <Text style={paint.text}>
          {"  "}
          <Text style={paint.faint}>⎿</Text>
          {"  price each line "}
          <Text style={paint.red}>1,912 ms</Text>
        </Text>
        <Text style={paint.text}>
          <Text style={paint.green}>●</Text> <Text style={paint.bold}>Read</Text>(price-lines.ts)
        </Text>
        <View style={styles.terminalPrompt}>
          <Text style={paint.accent}>❯</Text>
          <View style={paint.cursor} />
        </View>
      </View>
      <View style={styles.terminalStatus}>
        <Text style={paint.agent}>◆ Opus</Text>
        <Text style={paint.accent}>plan</Text>
        <Text style={paint.muted}>ctx 38%</Text>
      </View>
    </View>
  );
}

function LookCard({
  look,
  selected,
  onPick,
  children,
}: {
  look: Look;
  selected: boolean;
  onPick: (look: Look) => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const isCompact = useIsCompactFormFactor();
  const press = useCallback(() => onPick(look), [look, onPick]);
  const state = useMemo(() => ({ checked: selected }), [selected]);
  const style = useCallback(
    ({ hovered }: { hovered?: boolean }) => [
      styles.card,
      isCompact ? null : styles.cardShare,
      hovered && !selected ? styles.cardHovered : null,
      selected ? styles.cardSelected : null,
    ],
    [isCompact, selected],
  );
  const text = LOOK_TEXT[look];
  return (
    <PressHighlight
      accessibilityRole="radio"
      accessibilityState={state}
      accessibilityLabel={t(text.name)}
      onPress={press}
      style={style}
      testID={`look-${look}`}
    >
      <View style={styles.preview} aria-hidden>
        {children}
      </View>
      <View style={styles.caption}>
        <View
          style={[styles.radio, selected ? styles.radioSelected : null]}
          dataSet={ROUND_DATASET}
        />
        <View style={styles.captionText}>
          <Text style={styles.name}>{t(text.name)}</Text>
          <Text style={styles.hint}>{t(text.hint)}</Text>
        </View>
      </View>
    </PressHighlight>
  );
}

/** The three looks at the top of board 19.32. */
export function LookCards({
  value,
  palette,
  font,
  onPick,
}: {
  value: Look;
  palette: TerminalPalette;
  font: string;
  onPick: (look: Look) => void;
}) {
  const isCompact = useIsCompactFormFactor();
  const previews: Record<Look, ReactNode> = {
    wild: <WildPreview />,
    terminal: <TerminalPreview palette={palette} font={font} />,
    chat: <ChatPreview />,
  };
  return (
    <View style={isCompact ? styles.stack : styles.row} accessibilityRole="radiogroup">
      {LOOKS.map((look) => (
        <LookCard key={look} look={look} selected={look === value} onPick={onPick}>
          {previews[look]}
        </LookCard>
      ))}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  row: {
    flexDirection: "row",
    gap: 14,
  },
  stack: {
    gap: 14,
  },
  card: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.colors.borderDialog,
    padding: 10,
    gap: 10,
  },
  cardShare: {
    flex: 1,
    minWidth: 0,
  },
  cardHovered: {
    backgroundColor: theme.colors.surfaceCardHover,
  },
  cardSelected: {
    borderWidth: 2,
    borderColor: theme.colors.accent,
    padding: 9,
  },
  preview: {
    height: 150,
    borderRadius: 8,
    overflow: "hidden",
  },
  window: {
    flex: 1,
    backgroundColor: theme.colors.surface0,
  },
  shape: {
    position: "absolute",
  },
  text: {
    backgroundColor: theme.colors.surface4,
  },
  box: {
    backgroundColor: theme.colors.surface3,
  },
  faint: {
    backgroundColor: theme.colors.surfaceCard,
  },
  field: {
    borderWidth: 1,
    borderColor: theme.colors.borderDialog,
    backgroundColor: theme.colors.surfaceCard,
  },
  accent: {
    backgroundColor: theme.colors.accent,
  },
  rail: {
    position: "absolute",
    left: 0,
    top: 0,
    bottom: 0,
    width: 56,
    borderRightWidth: 1,
    borderRightColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  previewTitle: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 34,
    alignItems: "center",
  },
  previewTitleBar: {
    width: 46,
    height: 6,
    borderRadius: 3,
    backgroundColor: theme.colors.surface4,
  },
  terminalBar: {
    height: 17,
    paddingHorizontal: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderBottomWidth: 1,
  },
  terminalTab: {
    borderBottomWidth: 1.5,
  },
  terminalLines: {
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  terminalPrompt: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  terminalCursor: {
    width: 5,
    height: 10,
  },
  terminalStatus: {
    position: "absolute",
    left: 10,
    right: 10,
    bottom: 1,
    flexDirection: "row",
    gap: 8,
  },
  bold: {
    fontWeight: theme.fontWeight.semibold,
  },
  caption: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 4,
    paddingBottom: 2,
  },
  captionText: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  radio: {
    width: 16,
    height: 16,
    flexShrink: 0,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: theme.colors.foregroundMuted,
  },
  radioSelected: {
    borderWidth: 5,
    borderColor: theme.colors.accent,
  },
  name: {
    fontSize: 14 * theme.textScale,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  hint: {
    fontSize: 12 * theme.textScale,
    color: theme.colors.foregroundSecondary,
  },
}));
