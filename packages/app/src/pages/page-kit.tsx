import { Check, Search } from "lucide-react-native";
import { useCallback, useState, type ComponentType, type ReactNode } from "react";
import { Text, View, type StyleProp, type ViewStyle } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { Button } from "@/components/ui/button";
import { PressHighlight } from "@/components/ui/press-highlight";
import { ShellTextInput } from "@/shell/shell-text-input";
import { WEIGHT_MEDIUM, WEIGHT_REGULAR, WEIGHT_SEMIBOLD } from "@/shell/frame-type";
import type { Theme } from "@/styles/theme";

const ThemedCheck = withUnistyles(Check);
const ThemedSearch = withUnistyles(Search);
const accentForegroundMapping = (theme: Theme) => ({ color: theme.colors.accentForeground });
const mutedMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

const CHECKED = { checked: true } as const;
const UNCHECKED = { checked: false } as const;
const SELECTED = { selected: true } as const;
const UNSELECTED = { selected: false } as const;

/** Title, one line under it, and an optional action on the right, as at the top of each board. */
export function PageHeader({
  title,
  subtitle,
  action,
  showTitle = true,
}: {
  title: string;
  subtitle: string;
  action?: ReactNode;
  /** Phones show the title in the compact header instead. */
  showTitle?: boolean;
}) {
  return (
    <View style={styles.header}>
      <View style={styles.headerText}>
        {showTitle ? (
          <Text style={styles.title} accessibilityRole="header" numberOfLines={1}>
            {title}
          </Text>
        ) : null}
        <Text style={styles.subtitle} numberOfLines={1}>
          {subtitle}
        </Text>
      </View>
      {action}
    </View>
  );
}

/** The boards' round 32 pt buttons: the accent for the main action, outlined for the rest. */
export function PillButton({
  label,
  onPress,
  primary = false,
  icon,
  disabled,
  loading,
  testID,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  primary?: boolean;
  icon?: ComponentType<{ color: string; size: number }>;
  disabled?: boolean;
  loading?: boolean;
  testID?: string;
  accessibilityLabel?: string;
}) {
  return (
    <Button
      variant={primary ? "default" : "outline"}
      leftIcon={icon ?? null}
      onPress={onPress}
      disabled={disabled}
      loading={loading}
      numberOfLines={1}
      style={primary ? styles.pill : [styles.pill, styles.pillOutline]}
      textStyle={primary ? styles.pillTextPrimary : styles.pillText}
      testID={testID}
      accessibilityLabel={accessibilityLabel}
    >
      {label}
    </Button>
  );
}

/** A search box with the magnifier inside, as on the Jobs board. */
export function SearchBox({
  placeholder,
  accessibilityLabel,
  onChangeText,
  style,
  testID,
}: {
  placeholder: string;
  accessibilityLabel: string;
  onChangeText: (text: string) => void;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  return (
    <View style={[styles.search, style]}>
      <ThemedSearch size={14} strokeWidth={2} uniProps={mutedMapping} />
      <ShellTextInput
        initialValue=""
        onChangeText={onChangeText}
        placeholder={placeholder}
        accessibilityLabel={accessibilityLabel}
        style={styles.searchInput}
        testID={testID}
      />
    </View>
  );
}

export interface FilterOption<T extends string> {
  value: T;
  label: string;
}

/** A row of filters in one grey track; the chosen one is lifted. */
export function FilterTabs<T extends string>({
  options,
  value,
  onChange,
  testID,
}: {
  options: readonly FilterOption<T>[];
  value: T;
  onChange: (value: T) => void;
  testID?: string;
}) {
  return (
    <View style={styles.tabs} accessibilityRole="tablist" testID={testID}>
      {options.map((option) => (
        <FilterTab
          key={option.value}
          option={option}
          selected={option.value === value}
          onChange={onChange}
        />
      ))}
    </View>
  );
}

function FilterTab<T extends string>({
  option,
  selected,
  onChange,
}: {
  option: FilterOption<T>;
  selected: boolean;
  onChange: (value: T) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const press = useCallback(() => onChange(option.value), [onChange, option.value]);
  const hoverIn = useCallback(() => setHovered(true), []);
  const hoverOut = useCallback(() => setHovered(false), []);
  return (
    <PressHighlight
      accessibilityRole="tab"
      accessibilityState={selected ? SELECTED : UNSELECTED}
      onPress={press}
      onHoverIn={hoverIn}
      onHoverOut={hoverOut}
      style={[styles.tab, (selected || hovered) && styles.tabSelected]}
    >
      <Text numberOfLines={1} style={[styles.tabLabel, selected && styles.tabLabelSelected]}>
        {option.label}
      </Text>
    </PressHighlight>
  );
}

/** An 18 pt checkbox with its label and an optional line under it. */
export function CheckRow({
  checked,
  label,
  description,
  onChange,
  disabled,
  testID,
}: {
  checked: boolean;
  label: string;
  description?: string;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  testID?: string;
}) {
  const toggle = useCallback(() => onChange(!checked), [checked, onChange]);
  return (
    <PressHighlight
      accessibilityRole="checkbox"
      accessibilityState={checked ? CHECKED : UNCHECKED}
      onPress={toggle}
      disabled={disabled}
      style={styles.checkRow}
      testID={testID}
    >
      <CheckBox checked={checked} />
      <View style={styles.checkText}>
        <Text style={styles.checkLabel}>{label}</Text>
        {description ? <Text style={styles.checkDescription}>{description}</Text> : null}
      </View>
    </PressHighlight>
  );
}

/** The boards' 40 by 20 switch: filled with the accent when on, an outline when off. */
export function ToggleSwitch({
  value,
  onChange,
  accessibilityLabel,
  testID,
}: {
  value: boolean;
  onChange: (value: boolean) => void;
  accessibilityLabel: string;
  testID?: string;
}) {
  const toggle = useCallback(() => onChange(!value), [onChange, value]);
  return (
    <PressHighlight
      accessibilityRole="switch"
      accessibilityState={value ? CHECKED : UNCHECKED}
      accessibilityLabel={accessibilityLabel}
      onPress={toggle}
      style={[styles.switch, value ? styles.switchOn : styles.switchOff]}
      testID={testID}
    >
      <View style={value ? styles.knobOn : styles.knobOff} />
    </PressHighlight>
  );
}

export function CheckBox({ checked }: { checked: boolean }) {
  return (
    <View style={[styles.checkbox, checked && styles.checkboxChecked]}>
      {checked ? (
        <ThemedCheck size={13} strokeWidth={3} uniProps={accentForegroundMapping} />
      ) : null}
    </View>
  );
}

/** A card with a title, a line under it and an optional action at the top right. */
export function PageCard({
  title,
  subtitle,
  action,
  children,
  testID,
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
  children: ReactNode;
  testID?: string;
}) {
  return (
    <View style={styles.card} testID={testID}>
      <View style={styles.cardHeader}>
        <View style={styles.cardHeading}>
          <Text style={styles.cardTitle} accessibilityRole="header" numberOfLines={1}>
            {title}
          </Text>
          {subtitle ? <Text style={styles.cardSubtitle}>{subtitle}</Text> : null}
        </View>
        {action}
      </View>
      <View style={styles.cardBody}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  header: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    gap: theme.spacing[4],
  },
  headerText: {
    flexShrink: 1,
    minWidth: 0,
    gap: theme.spacing[1],
  },
  title: {
    fontSize: 26,
    fontWeight: WEIGHT_SEMIBOLD,
    letterSpacing: -0.39,
    color: theme.colors.foreground,
  },
  subtitle: {
    fontSize: 13.5,
    color: theme.colors.foregroundSecondary,
  },
  pill: {
    height: 32,
    paddingHorizontal: 16,
    gap: 6,
    flexShrink: 0,
  },
  pillOutline: {
    borderColor: theme.colors.border,
  },
  pillTextPrimary: {
    fontSize: 13,
    fontWeight: WEIGHT_SEMIBOLD,
  },
  pillText: {
    fontSize: 13,
    fontWeight: WEIGHT_MEDIUM,
    color: theme.colors.foreground,
  },
  search: {
    width: 300,
    height: 32,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: theme.colors.surfaceField,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    height: 30,
    // The box around it is the field; a second ring on the text would draw inside it.
    outlineWidth: 0,
    fontSize: 13,
    color: theme.colors.foreground,
    fontFamily: theme.fontFamily.ui,
  },
  tabs: {
    flexDirection: "row",
    gap: 2,
    padding: 2,
    borderRadius: 8,
    backgroundColor: theme.colors.surfaceField,
    flexShrink: 0,
  },
  tab: {
    height: 28,
    paddingHorizontal: 12,
    borderRadius: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  tabSelected: {
    backgroundColor: theme.colors.surfaceCardHover,
  },
  tabLabel: {
    fontSize: 12.5,
    fontWeight: WEIGHT_REGULAR,
    color: theme.colors.foregroundSecondary,
  },
  tabLabelSelected: {
    fontWeight: WEIGHT_MEDIUM,
    color: theme.colors.foreground,
  },
  checkRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
  },
  checkbox: {
    marginTop: 1,
    width: 18,
    height: 18,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: theme.colors.foregroundMuted,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  checkboxChecked: {
    backgroundColor: theme.colors.accent,
    borderColor: theme.colors.accent,
  },
  switch: {
    width: 40,
    height: 20,
    borderRadius: 10,
    flexShrink: 0,
  },
  switchOn: {
    backgroundColor: theme.colors.accent,
  },
  switchOff: {
    borderWidth: 1.5,
    borderColor: theme.colors.foregroundMuted,
  },
  knobOn: {
    position: "absolute",
    right: 4,
    top: 4,
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: theme.colors.accentForeground,
  },
  knobOff: {
    position: "absolute",
    left: 3.5,
    top: 3.5,
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: theme.colors.foregroundSecondary,
  },
  checkText: {
    flexShrink: 1,
    gap: 2,
  },
  checkLabel: {
    fontSize: 13.5,
    color: theme.colors.foreground,
  },
  checkDescription: {
    fontSize: 12,
    color: theme.colors.foregroundSecondary,
  },
  card: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.colors.border,
    overflow: "hidden",
  },
  cardHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: theme.spacing[3],
    paddingTop: 14,
    paddingHorizontal: 18,
    paddingBottom: 12,
  },
  cardHeading: {
    flexShrink: 1,
    minWidth: 0,
    gap: 3,
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: WEIGHT_SEMIBOLD,
    color: theme.colors.foreground,
  },
  cardSubtitle: {
    fontSize: 12.5,
    color: theme.colors.foregroundSecondary,
  },
  cardBody: {
    paddingHorizontal: 18,
    paddingBottom: 16,
    gap: 10,
  },
}));
