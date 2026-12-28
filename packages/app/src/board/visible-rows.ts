import type { ScrollView } from "react-native";

/** Rows on screen and how far each is from the top, to find the place again at other sizes. */
export interface VisibleRow {
  id: string;
  offset: number;
}

export function rowDataSet(_id: string): { row: string } | undefined {
  return undefined;
}

/** Web only: a phone draws every look at the same width and keeps its own place. */
export function readVisibleRows(_scroll: ScrollView | null): VisibleRow[] {
  return [];
}

/** Where to scroll to put the first of these rows still in the chat back where it was. */
export function topForRows(
  _scroll: ScrollView | null,
  _rows: readonly VisibleRow[],
): number | null {
  return null;
}
