import { withUnistyles } from "react-native-unistyles";
import { EditingTextInput } from "@/components/ui/text-input";
import type { Theme } from "@/styles/theme";

/** The editing input with the theme's placeholder and selection colours. */
export const ShellTextInput = withUnistyles(EditingTextInput, (theme: Theme) => ({
  placeholderTextColor: theme.colors.foregroundMuted,
  selectionColor: theme.colors.foreground,
}));
