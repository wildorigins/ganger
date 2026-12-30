import type { RefObject } from "react";
import type { View } from "react-native";

export interface SlidingHighlight {
  /** Highlights only slide between elements of the same group. */
  group: string;
  active: boolean;
  axis: "x" | "y";
}

/** Slides the highlight between items on the web. The phone apps move it at once. */
export function useSlidingHighlight(
  _element: RefObject<View | null>,
  _highlight: SlidingHighlight,
): void {}
