import { ROUND_DATASET } from "@/styles/round";
import { useCallback, useMemo, useState, type ComponentType, type ReactNode } from "react";
import { Text, View, type StyleProp, type ViewStyle } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { ChevronDown, Plus } from "lucide-react-native";
import { ProviderLogo } from "@/components/provider-logo";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { PressHighlight } from "@/components/ui/press-highlight";
import { useIsCompactFormFactor } from "@/constants/layout";
import { WEIGHT_MEDIUM, WEIGHT_REGULAR, WEIGHT_SEMIBOLD } from "@/shell/frame-type";

// The Settings boards (19.15 to 19.22) draw every page from the same few parts; their sizes
// come from the boards' own measurements rather than the app's type scale.

const ThemedPlus = withUnistyles(Plus, (theme) => ({ color: theme.colors.foregroundSecondary }));

type IconComponent = ComponentType<{ color: string; size: number; strokeWidth?: number }>;

const ThemedChevron = withUnistyles(ChevronDown, (theme) => ({
  color: theme.colors.foregroundSecondary,
}));

export interface RowAction {
  label: string;
  onPress: () => void;
  testID?: string;
  disabled?: boolean;
}

export type HeadingAction = RowAction & {
  icon?: IconComponent;
  /** Outlined instead of filled, for a page whose main thing is not its button. */
  quiet?: boolean;
};

/** The title block at the top of a Ganger page such as Connections or Network. */
export function PageHeading({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle: string;
  action?: HeadingAction | null;
}) {
  // On compact the back header already carries the title.
  const isCompact = useIsCompactFormFactor();
  return (
    <View style={styles.heading}>
      <View style={styles.headingText}>
        {isCompact ? null : (
          <Text style={styles.pageTitle} accessibilityRole="header" numberOfLines={1}>
            {title}
          </Text>
        )}
        <Text style={styles.pageSubtitle}>{subtitle}</Text>
      </View>
      {action?.quiet ? <PillButton {...action} /> : null}
      {action && !action.quiet ? <AccentButton {...action} /> : null}
    </View>
  );
}

/** A titled group of rows inside a page, its rows in an outlined list. */
export function PageSection({
  title,
  subtitle,
  children,
  testID,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
  testID?: string;
}) {
  return (
    <View style={styles.section} testID={testID}>
      <View style={styles.sectionHeading}>
        <Text style={styles.sectionTitle} accessibilityRole="header">
          {title}
        </Text>
        <Text style={styles.sectionSubtitle}>{subtitle}</Text>
      </View>
      <View style={styles.list}>{children}</View>
    </View>
  );
}

/**
 * A card with an optional title and hint above its content. Filled cards sit on the window as
 * panels (Network); outlined ones are lists of settings (Permissions, Appearance).
 */
export function PagePanel({
  title,
  hint,
  action,
  children,
  outlined = false,
  headerStyle,
  style,
  testID,
}: {
  title?: string;
  hint?: string;
  action?: HeadingAction | null;
  children: ReactNode;
  outlined?: boolean;
  headerStyle?: StyleProp<ViewStyle>;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  return (
    <View style={[outlined ? styles.list : styles.card, style]} testID={testID}>
      {title ? (
        <View style={[styles.panelHeader, headerStyle]}>
          <View style={styles.panelHeading}>
            <Text style={styles.panelTitle} accessibilityRole="header" numberOfLines={1}>
              {title}
            </Text>
            {hint ? <Text style={styles.panelHint}>{hint}</Text> : null}
          </View>
          {action ? <PillButton {...action} /> : null}
        </View>
      ) : null}
      {children}
    </View>
  );
}

export type StatusTone = "success" | "warning" | "danger" | "muted";

export function StatusLine({ tone, label }: { tone: StatusTone; label: string }) {
  return (
    <View style={styles.status}>
      <View dataSet={ROUND_DATASET} style={DOT_STYLES[tone]} />
      <Text style={styles.statusLabel} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

/** One row of a list: a logo, two lines of text, a status and an action. */
export function ListRow({
  provider,
  serverId,
  title,
  subtitle,
  status,
  action,
  first,
  testID,
}: {
  /** Whose logo the row carries. A row that adds something has a plus instead. */
  provider?: string;
  serverId?: string;
  title: string;
  subtitle: string;
  status?: { tone: StatusTone; label: string };
  action?: RowAction | null;
  first: boolean;
  testID?: string;
}) {
  return (
    <View style={first ? styles.row : [styles.row, styles.rowDivider]} testID={testID}>
      <View style={styles.rowMark}>
        {provider ? (
          <ProviderLogo provider={provider} serverId={serverId} size={22} />
        ) : (
          <ThemedPlus size={20} />
        )}
      </View>
      <View style={styles.rowText}>
        <Text style={styles.rowTitle} numberOfLines={1}>
          {title}
        </Text>
        <Text style={styles.rowSubtitle} numberOfLines={1}>
          {subtitle}
        </Text>
      </View>
      {status ? (
        <View style={styles.rowStatus}>
          <StatusLine tone={status.tone} label={status.label} />
        </View>
      ) : null}
      {action ? <PillButton {...action} /> : null}
    </View>
  );
}

export function LetterTile({ letter }: { letter: string }) {
  return (
    <View style={styles.tile}>
      <Text style={styles.tileLetter}>{letter}</Text>
    </View>
  );
}

/** A row of a settings card: its label and hint on the left, its control on the right. */
export function SettingRow({
  label,
  hint,
  first,
  children,
  testID,
}: {
  label: string;
  hint?: string | null;
  first: boolean;
  children?: ReactNode;
  testID?: string;
}) {
  return (
    <View style={first ? styles.setting : [styles.setting, styles.rowDivider]} testID={testID}>
      <View style={styles.settingText}>
        <Text style={styles.settingLabel}>{label}</Text>
        {hint ? <Text style={styles.settingHint}>{hint}</Text> : null}
      </View>
      {children}
    </View>
  );
}

/** The outlined round button the boards use for row actions such as Manage or Add an address. */
interface PressState {
  hovered?: boolean;
  pressed?: boolean;
}

/** A Pressable style that adds the hover look, and dims the control while it is disabled. */
function usePressStyle(
  base: StyleProp<ViewStyle>,
  hover: StyleProp<ViewStyle>,
  disabled: boolean | undefined,
) {
  return useCallback(
    ({ hovered }: PressState) => [
      base,
      hovered && !disabled ? hover : null,
      disabled ? styles.disabled : null,
    ],
    [base, disabled, hover],
  );
}

export function PillButton({ label, onPress, testID, disabled, icon: Icon }: HeadingAction) {
  const style = usePressStyle(styles.pill, styles.pillHovered, disabled);
  return (
    <PressHighlight
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
      style={style}
    >
      {Icon ? <ThemedIcon icon={Icon} size={14} /> : null}
      <Text style={styles.pillLabel} numberOfLines={1}>
        {label}
      </Text>
    </PressHighlight>
  );
}

/** The filled accent button for a page's main action, such as Add a connection. */
export function AccentButton({ label, onPress, testID, disabled, icon: Icon }: HeadingAction) {
  const style = usePressStyle(styles.accent, styles.accentHovered, disabled);
  return (
    <PressHighlight
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
      style={style}
    >
      {Icon ? <ThemedAccentIcon icon={Icon} size={15} /> : null}
      <Text style={styles.accentLabel} numberOfLines={1}>
        {label}
      </Text>
    </PressHighlight>
  );
}

/** A text link in the accent colour, such as Allow on a blocked address. */
export function LinkButton({ label, onPress, testID, disabled }: RowAction) {
  const style = usePressStyle(styles.link, styles.pillHovered, disabled);
  return (
    <PressHighlight
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      testID={testID}
      style={style}
    >
      <Text style={styles.linkLabel} numberOfLines={1}>
        {label}
      </Text>
    </PressHighlight>
  );
}

function ThemedIcon({ icon: Icon, size }: { icon: IconComponent; size: number }) {
  const Themed = useMemo(
    () => withUnistyles(Icon, (theme) => ({ color: theme.colors.foreground })),
    [Icon],
  );
  return <Themed size={size} strokeWidth={2} />;
}

function ThemedAccentIcon({ icon: Icon, size }: { icon: IconComponent; size: number }) {
  const Themed = useMemo(
    () => withUnistyles(Icon, (theme) => ({ color: theme.colors.accentForeground })),
    [Icon],
  );
  return <Themed size={size} strokeWidth={2.2} />;
}

export interface ChoiceOption<T extends string> {
  value: T;
  label: string;
}

/**
 * A row of mutually exclusive choices, such as Allow, Ask first and Never. Each choice keeps to
 * one line and truncates rather than wrapping.
 */
export function ChoiceGroup<T extends string>({
  options,
  value,
  onChange,
  disabled,
  size = "sm",
  style,
  testID,
}: {
  options: readonly ChoiceOption<T>[];
  value: T | null;
  onChange: (value: T) => void;
  disabled?: boolean;
  size?: "sm" | "md";
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  return (
    <View
      style={[size === "md" ? styles.choicesMd : styles.choices, style]}
      accessibilityRole="radiogroup"
      testID={testID}
    >
      {options.map((option) => (
        <Choice
          key={option.value}
          option={option}
          selected={option.value === value}
          disabled={disabled}
          size={size}
          onChange={onChange}
          testID={testID ? `${testID}-${option.value}` : undefined}
        />
      ))}
    </View>
  );
}

function Choice<T extends string>({
  option,
  selected,
  disabled,
  size,
  onChange,
  testID,
}: {
  option: ChoiceOption<T>;
  selected: boolean;
  disabled?: boolean;
  size: "sm" | "md";
  onChange: (value: T) => void;
  testID?: string;
}) {
  const handlePress = useCallback(() => onChange(option.value), [onChange, option.value]);
  const accessibilityState = useMemo(() => ({ checked: selected, disabled }), [disabled, selected]);
  const style = useCallback(
    ({ hovered }: PressState) => {
      let fill: StyleProp<ViewStyle> = null;
      if (selected) fill = styles.choiceSelected;
      else if (hovered && !disabled) fill = styles.choiceHovered;
      return [size === "md" ? styles.choiceMd : styles.choice, fill];
    },
    [disabled, selected, size],
  );
  return (
    <PressHighlight
      onPress={handlePress}
      disabled={disabled}
      accessibilityRole="radio"
      accessibilityState={accessibilityState}
      testID={testID}
      style={style}
    >
      <Text
        style={[
          size === "md" ? styles.choiceLabelMd : styles.choiceLabel,
          selected ? styles.choiceLabelSelected : null,
        ]}
        numberOfLines={1}
      >
        {option.label}
      </Text>
    </PressHighlight>
  );
}

export interface SelectOption<T extends string> {
  value: T;
  label: string;
  description?: string;
}

/** A field that opens a list of options, such as "45 min" or "Codex". */
export function SelectBox<T extends string>({
  value,
  label,
  options,
  onChange,
  disabled,
  width,
  size = "sm",
  title,
  testID,
}: {
  value: T | null;
  /** What the field shows; the chosen option's label when left out. */
  label?: string;
  options: readonly SelectOption<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
  width?: number;
  /** sm for a row's control, md for the Who does what panel, field for a dialog's form. */
  size?: "sm" | "md" | "field";
  /** The heading of the list when it opens as a sheet on a phone. */
  title: string;
  testID?: string;
}) {
  const [open, setOpen] = useState(false);
  const shown = label ?? options.find((option) => option.value === value)?.label ?? "";
  const fieldStyle = useMemo(
    () => [size === "md" ? styles.selectMd : styles.select, width ? { width } : styles.fill],
    [size, width],
  );
  const labelStyle = size === "sm" ? styles.selectLabel : styles.selectLabelMd;
  const triggerStyle = useCallback(
    ({ hovered }: PressState) => [
      fieldStyle,
      hovered || open ? styles.selectHovered : null,
      disabled ? styles.disabled : null,
    ],
    [disabled, fieldStyle, open],
  );
  return (
    <DropdownMenu open={open} onOpenChange={setOpen} compactMode="sheet">
      <DropdownMenuTrigger
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={title}
        testID={testID}
        style={triggerStyle}
      >
        <Text style={labelStyle} numberOfLines={1}>
          {shown}
        </Text>
        <ThemedChevron size={14} strokeWidth={2} />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        offset={4}
        minWidth={width ? Math.max(width, 160) : 200}
        sheetTitle={title}
        testID={testID ? `${testID}-menu` : undefined}
      >
        {options.map((option) => (
          <SelectItem
            key={option.value}
            option={option}
            selected={option.value === value}
            onChange={onChange}
            testID={testID ? `${testID}-option-${option.value}` : undefined}
          />
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SelectItem<T extends string>({
  option,
  selected,
  onChange,
  testID,
}: {
  option: SelectOption<T>;
  selected: boolean;
  onChange: (value: T) => void;
  testID?: string;
}) {
  const handleSelect = useCallback(() => onChange(option.value), [onChange, option.value]);
  return (
    <DropdownMenuItem
      onSelect={handleSelect}
      selected={selected}
      showSelectedCheck
      description={option.description}
      testID={testID}
    >
      {option.label}
    </DropdownMenuItem>
  );
}

/** The columns most Settings pages lay their cards in, 18 px apart; one column on a phone. */
export function PageColumns({ children }: { children: ReactNode }) {
  const isCompact = useIsCompactFormFactor();
  return <View style={isCompact ? styles.columnsCompact : styles.columns}>{children}</View>;
}

/** One column, sharing the row by its flex as the boards do. */
export function PageColumn({ flex = 1, children }: { flex?: number; children: ReactNode }) {
  const isCompact = useIsCompactFormFactor();
  const style = useMemo(() => [styles.column, { flex }], [flex]);
  return <View style={isCompact ? styles.columnCompact : style}>{children}</View>;
}

const styles = StyleSheet.create((theme) => ({
  heading: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    gap: 16,
  },
  headingText: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  pageTitle: {
    color: theme.colors.foreground,
    fontSize: 26 * theme.textScale,
    fontWeight: WEIGHT_SEMIBOLD,
    letterSpacing: -0.39,
  },
  pageSubtitle: {
    color: theme.colors.foregroundSecondary,
    fontSize: 13.5 * theme.textScale,
  },
  section: {
    gap: 8,
  },
  sectionHeading: {
    gap: 3,
  },
  sectionTitle: {
    color: theme.colors.foreground,
    fontSize: 17 * theme.textScale,
    fontWeight: WEIGHT_SEMIBOLD,
  },
  sectionSubtitle: {
    color: theme.colors.foregroundSecondary,
    fontSize: 12.5 * theme.textScale,
  },
  list: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.colors.border,
    overflow: "hidden",
  },
  card: {
    backgroundColor: theme.colors.surfaceCard,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.colors.border,
    overflow: "hidden",
  },
  panelHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 12,
    paddingHorizontal: 18,
    paddingTop: 14,
    paddingBottom: 10,
  },
  panelHeading: {
    flexShrink: 1,
    minWidth: 0,
    gap: 3,
  },
  panelTitle: {
    color: theme.colors.foreground,
    fontSize: 15 * theme.textScale,
    fontWeight: WEIGHT_SEMIBOLD,
  },
  panelHint: {
    color: theme.colors.foregroundSecondary,
    fontSize: 12.5 * theme.textScale,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    height: 54,
    paddingHorizontal: 16,
  },
  rowDivider: {
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
  },
  rowMark: {
    width: 24,
    alignItems: "center",
  },
  tile: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: theme.colors.border,
    alignItems: "center",
    justifyContent: "center",
  },
  tileLetter: {
    color: theme.colors.foreground,
    fontSize: 15 * theme.textScale,
    fontWeight: WEIGHT_SEMIBOLD,
  },
  rowText: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  rowTitle: {
    color: theme.colors.foreground,
    fontSize: 14 * theme.textScale,
    fontWeight: WEIGHT_MEDIUM,
  },
  rowSubtitle: {
    color: theme.colors.foregroundSecondary,
    fontSize: 12.5 * theme.textScale,
  },
  rowStatus: {
    width: 140,
  },
  status: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  statusLabel: {
    color: theme.colors.foregroundSecondary,
    fontSize: 12.5 * theme.textScale,
  },
  setting: {
    minHeight: 56,
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
  settingText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  settingLabel: {
    color: theme.colors.foreground,
    fontSize: 13.5 * theme.textScale,
  },
  settingHint: {
    color: theme.colors.foregroundSecondary,
    fontSize: 12 * theme.textScale,
  },
  pill: {
    height: 30,
    paddingHorizontal: 14,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: theme.colors.border,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexShrink: 0,
  },
  pillHovered: {
    backgroundColor: theme.colors.surfaceCardHover,
  },
  pillLabel: {
    color: theme.colors.foreground,
    fontSize: 12.5 * theme.textScale,
    fontWeight: WEIGHT_MEDIUM,
  },
  accent: {
    height: 32,
    paddingHorizontal: 16,
    borderRadius: 16,
    backgroundColor: theme.colors.accent,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexShrink: 0,
  },
  accentHovered: {
    backgroundColor: theme.colors.accentBright,
  },
  accentLabel: {
    color: theme.colors.accentForeground,
    fontSize: 13 * theme.textScale,
    fontWeight: WEIGHT_SEMIBOLD,
  },
  link: {
    height: 28,
    paddingHorizontal: 10,
    borderRadius: 6,
    justifyContent: "center",
    flexShrink: 0,
  },
  linkLabel: {
    color: theme.colors.accent,
    fontSize: 12.5 * theme.textScale,
  },
  disabled: {
    opacity: 0.5,
  },
  choices: {
    flexDirection: "row",
    gap: 2,
    padding: 2,
    borderRadius: 8,
    backgroundColor: theme.colors.surfaceField,
    flexShrink: 0,
  },
  choicesMd: {
    flexDirection: "row",
    gap: 4,
    padding: 3,
    borderRadius: 8,
    backgroundColor: theme.colors.surfaceField,
    flexShrink: 0,
  },
  // As in CSS flex: a choice longer than its share keeps its words, the others share the rest.
  choice: {
    flex: 1,
    minWidth: "auto",
    height: 28,
    paddingHorizontal: 12,
    borderRadius: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  choiceMd: {
    flex: 1,
    minWidth: "auto",
    height: 30,
    paddingHorizontal: 12,
    borderRadius: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  choiceSelected: {
    backgroundColor: theme.colors.surface4,
  },
  choiceHovered: {
    backgroundColor: theme.colors.surfaceCardHover,
  },
  choiceLabel: {
    color: theme.colors.foregroundSecondary,
    fontSize: 12.5 * theme.textScale,
    fontWeight: WEIGHT_REGULAR,
  },
  choiceLabelMd: {
    color: theme.colors.foregroundSecondary,
    fontSize: 13 * theme.textScale,
    fontWeight: WEIGHT_REGULAR,
  },
  choiceLabelSelected: {
    color: theme.colors.foreground,
    fontWeight: WEIGHT_MEDIUM,
  },
  select: {
    height: 32,
    paddingHorizontal: 10,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surfaceField,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    flexShrink: 0,
  },
  selectMd: {
    height: 34,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surfaceField,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  selectHovered: {
    backgroundColor: theme.colors.surfaceCardHover,
  },
  fill: {
    alignSelf: "stretch",
  },
  selectLabel: {
    flexShrink: 1,
    minWidth: 0,
    color: theme.colors.foreground,
    fontSize: 13 * theme.textScale,
  },
  selectLabelMd: {
    flexShrink: 1,
    minWidth: 0,
    color: theme.colors.foreground,
    fontSize: 13.5 * theme.textScale,
  },
  columns: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 18,
  },
  columnsCompact: {
    flexDirection: "column",
    gap: 18,
  },
  column: {
    minWidth: 0,
    gap: 18,
  },
  columnCompact: {
    gap: 18,
  },
  dotSuccess: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: theme.colors.statusDotSuccess,
  },
  dotWarning: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: theme.colors.statusDotWarning,
  },
  dotDanger: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: theme.colors.statusDotDanger,
  },
  dotMuted: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: theme.colors.foregroundMuted,
  },
}));

const DOT_STYLES = {
  get success() {
    return styles.dotSuccess;
  },
  get warning() {
    return styles.dotWarning;
  },
  get danger() {
    return styles.dotDanger;
  },
  get muted() {
    return styles.dotMuted;
  },
};
