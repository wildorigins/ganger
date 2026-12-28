import { Text } from "react-native";
import { StyleSheet } from "react-native-unistyles";

/** Stands between two parts of the Terminal look's status line. */
export function StatusBar() {
  return (
    <Text selectable={false} style={styles.bar} aria-hidden>
      │
    </Text>
  );
}

const styles = StyleSheet.create((theme) => ({
  bar: {
    fontSize: 11.5 * theme.textScale,
    color: theme.colors.foregroundExtraMuted,
  },
}));
