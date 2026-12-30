import type { RefObject } from "react";
import type { View } from "react-native";

export interface PagePlace {
  /** What is shown. A change of it is a change of page. */
  id: string;
  /** Tabs come from the side, pages of the rail from above or below. */
  kind: "tab" | "page";
  /** Its place among the tabs, which says the side it comes from. */
  order: number;
  /** The same for the rail, from the top. */
  railPlace: number;
}

export function usePageArrival(_element: RefObject<View | null>, _place: PagePlace): void {}
