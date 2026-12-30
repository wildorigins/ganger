import type { ScrollView } from "react-native";
import type { VisibleRow } from "./visible-rows";

// A look can fold a tool call into its neighbours, so the row at the top may not be there in the
// next one. One of these will be.
const ROWS_KEPT = 8;

export function rowDataSet(id: string): { row: string } {
  return { row: id };
}

function nodeOf(scroll: ScrollView | null): HTMLElement | null {
  return (scroll?.getScrollableNode() as HTMLElement | undefined) ?? null;
}

function rowsIn(node: HTMLElement): HTMLElement[] {
  return [...node.querySelectorAll<HTMLElement>("[data-row]")];
}

/** Where a row is drawn, or null when it is not on the page. */
export function rowElement(scroll: ScrollView | null, id: string): HTMLElement | null {
  return nodeOf(scroll)?.querySelector(`[data-row="${CSS.escape(id)}"]`) ?? null;
}

export function readVisibleRows(scroll: ScrollView | null): VisibleRow[] {
  const node = nodeOf(scroll);
  if (!node) return [];
  const { top, bottom } = node.getBoundingClientRect();
  const visible: VisibleRow[] = [];
  for (const row of rowsIn(node)) {
    const box = row.getBoundingClientRect();
    if (box.bottom <= top) continue;
    if (box.top >= bottom || visible.length === ROWS_KEPT) break;
    visible.push({ id: row.dataset.row ?? "", offset: Math.round(box.top - top) });
  }
  return visible;
}

export function topForRows(scroll: ScrollView | null, rows: readonly VisibleRow[]): number | null {
  const node = nodeOf(scroll);
  if (!node || rows.length === 0) return null;
  const present = new Map(rowsIn(node).map((row) => [row.dataset.row, row]));
  const kept = rows.find((row) => present.has(row.id));
  const row = kept && present.get(kept.id);
  if (!row) return null;
  const distance = row.getBoundingClientRect().top - node.getBoundingClientRect().top;
  return Math.max(0, node.scrollTop + distance - kept.offset);
}
