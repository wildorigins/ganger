import type { ReactNode } from "react";
import { View } from "react-native";

/** Room that opens and closes under a row. The phone apps change it at once. */
export function Fold({ open, children }: { open: boolean; children: ReactNode }) {
  return open ? <View>{children}</View> : null;
}

const TURNED = { transform: [{ rotate: "90deg" }] } as const;

/** A chevron that points down while what it opens is open. */
export function Turn({ open, children }: { open: boolean; children: ReactNode }) {
  return <View style={open ? TURNED : null}>{children}</View>;
}
