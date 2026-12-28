import type { ShellIconName } from "@/shell/shell-icons";

export type PaletteSectionId = "jobs" | "chats" | "projects" | "actions";

/** A palette key chord the row answers to while the palette is open, such as Ctrl P. */
export type PaletteChord = "p" | "n" | "j";

export interface PaletteItem {
  id: string;
  section: PaletteSectionId;
  icon: ShellIconName;
  title: string;
  /** The muted text on the right: "Working · booking-app", "Planner", "Settings". */
  detail: string | null;
  chord?: PaletteChord;
  keywords: readonly string[];
  /** Shown before anything is typed; the rest wait for a query. */
  always: boolean;
  /** Always listed, matching or not, ahead of the matches: the palette's main actions. */
  pinned?: boolean;
  run(): void;
  /** More things to do with this row, which Tab lists. */
  more?: readonly PaletteItem[];
}

export interface PaletteSection {
  id: PaletteSectionId;
  items: PaletteItem[];
}

const SECTION_ORDER: readonly PaletteSectionId[] = ["jobs", "chats", "projects", "actions"];
/** Jobs and projects are capped so the actions below them stay in reach. */
const SECTION_LIMIT: Record<PaletteSectionId, number> = {
  jobs: 5,
  chats: 5,
  projects: 4,
  actions: 12,
};

const PINNED_SCORE = 10;

function normalize(text: string): string {
  return text.toLocaleLowerCase().normalize("NFKD").replace(/\p{M}/gu, "");
}

/**
 * How well a row matches: the start of its title beats the start of a word in it, which beats
 * anywhere in it, which beats a keyword or its detail text. Zero is no match.
 */
export function scorePaletteItem(item: PaletteItem, query: string): number {
  if (item.pinned) return PINNED_SCORE;
  const needle = normalize(query.trim());
  if (!needle) return item.always ? 1 : 0;
  const title = normalize(item.title);
  if (title.startsWith(needle)) return 5;
  if (title.split(/[\s›·:“”"'-]+/).some((word) => word.startsWith(needle))) return 4;
  if (title.includes(needle)) return 3;
  if (item.keywords.some((keyword) => normalize(keyword).startsWith(needle))) return 2;
  if (item.detail && normalize(item.detail).includes(needle)) return 1;
  return 0;
}

/** The matching rows, best first within each section, sections in a fixed order. */
export function buildPaletteSections(items: readonly PaletteItem[], query: string) {
  const sections: PaletteSection[] = [];
  for (const id of SECTION_ORDER) {
    const ranked = items
      .filter((item) => item.section === id)
      .map((item, index) => ({ item, index, score: scorePaletteItem(item, query) }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .slice(0, SECTION_LIMIT[id])
      .map((entry) => entry.item);
    if (ranked.length > 0) sections.push({ id, items: ranked });
  }
  return sections;
}

/** The next selectable row from `activeId`, wrapping at either end. */
export function movePaletteSelection(
  rows: readonly PaletteItem[],
  activeId: string | null,
  direction: 1 | -1,
): string | null {
  if (rows.length === 0) return null;
  const index = rows.findIndex((row) => row.id === activeId);
  if (index < 0) return rows[direction === 1 ? 0 : rows.length - 1].id;
  return rows[(index + direction + rows.length) % rows.length].id;
}

/** A goal as the "Plan a goal" row quotes it, shortened so the row stays on one line. */
export function quoteGoal(goal: string, max = 48): string {
  const trimmed = goal.trim().replace(/\s+/g, " ");
  return trimmed.length > max ? trimmed.slice(0, max).trimEnd() : trimmed;
}
