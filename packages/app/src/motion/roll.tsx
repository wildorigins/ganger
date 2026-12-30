import { useMemo } from "react";
import { Text } from "react-native";
import { withUnistyles } from "react-native-unistyles";
import type { Theme } from "@/styles/theme";

/** Words or a number that roll over when they change. The phone apps change them in place. */
export function Roll({ text }: { text: string }) {
  return <Text>{text}</Text>;
}

/** Words that say what is happening now, with a light passing along them. */
export function ShiningWords({ text, dim }: { text: string; dim: string; lit: string }) {
  const style = useMemo(() => ({ color: dim }), [dim]);
  return <Text style={style}>{text}</Text>;
}

export const Shine = withUnistyles(ShiningWords, (theme: Theme) => ({
  dim: theme.colors.foregroundSecondary,
  lit: theme.colors.foreground,
}));
