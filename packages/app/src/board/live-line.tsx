import { useState } from "react";
import { StyleSheet } from "react-native-unistyles";
import { Text } from "react-native";
import { Flash } from "@/motion/flash";
import { Fold } from "@/motion/fold";
import { CODE_SURFACE_DATASET } from "@/styles/code-surface";

/** The newest line a running command printed. It folds away once the command is done. */
export function LiveLine({ text }: { text: string | null }) {
  const [last, setLast] = useState(text);
  if (text !== null && text !== last) setLast(text);
  return (
    <Fold open={text !== null}>
      <Flash on={last ?? ""}>
        <Text
          numberOfLines={1}
          style={styles.line}
          dataSet={CODE_SURFACE_DATASET}
          testID="job-live"
        >
          {last}
        </Text>
      </Flash>
    </Fold>
  );
}

const styles = StyleSheet.create((theme) => ({
  line: {
    paddingLeft: 36,
    paddingRight: 12,
    paddingBottom: 8,
    fontSize: 12 * theme.textScale,
    lineHeight: 20 * theme.textScale,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foregroundSecondary,
  },
}));
