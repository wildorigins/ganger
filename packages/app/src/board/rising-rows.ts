import type { RefObject } from "react";
import type { ScrollView } from "react-native";

import type { ArrivingRow } from "@/board/arrived-rows";

/** Web only: rows appear in place in the phone apps. */
export function useRisingRows(
  _scroll: RefObject<ScrollView | null>,
  _rows: readonly ArrivingRow[],
): void {}
