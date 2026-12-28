import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";

/** A key or chord in a small outlined chip, as the boards draw "Ctrl K" and "Esc". */
export function KeyHint({ label }: { label: string }) {
  return (
    <View style={styles.chip}>
      <Text numberOfLines={1} style={styles.label}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  chip: {
    height: 20,
    flexShrink: 0,
    paddingHorizontal: 6,
    borderRadius: 5,
    borderWidth: 1,
    borderColor: theme.colors.borderDialog,
    flexDirection: "row",
    alignItems: "center",
  },
  label: {
    fontSize: 11 * theme.textScale,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foregroundMuted,
  },
}));
