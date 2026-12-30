import type { ScrollView } from "react-native";

/** Keeps a chat at its end as it grows. */
export function glideToEnd(scroll: ScrollView | null): void {
  scroll?.scrollToEnd({ animated: false });
}
