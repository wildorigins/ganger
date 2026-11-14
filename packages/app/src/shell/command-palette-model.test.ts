import { describe, expect, it } from "vitest";
import {
  buildPaletteSections,
  movePaletteSelection,
  quoteGoal,
  scorePaletteItem,
  type PaletteItem,
} from "./command-palette-model";

function item(overrides: Partial<PaletteItem> & Pick<PaletteItem, "id" | "title">): PaletteItem {
  return {
    section: "actions",
    icon: "plus",
    detail: null,
    keywords: [],
    always: false,
    run: () => undefined,
    ...overrides,
  };
}

describe("scorePaletteItem", () => {
  it("ranks the start of the title over a word inside it over anywhere in it", () => {
    const start = scorePaletteItem(item({ id: "a", title: "Reminder settings page" }), "rem");
    const word = scorePaletteItem(item({ id: "b", title: "Text message reminders" }), "rem");
    const inside = scorePaletteItem(item({ id: "c", title: "Fix the premium flag" }), "rem");
    expect(start).toBeGreaterThan(word);
    expect(word).toBeGreaterThan(inside);
    expect(inside).toBeGreaterThan(0);
  });

  it("matches keywords and the detail text, ignoring case and accents", () => {
    expect(
      scorePaletteItem(item({ id: "a", title: "Go to Board", keywords: ["open"] }), "OP"),
    ).toBe(2);
    expect(scorePaletteItem(item({ id: "b", title: "Job", detail: "Réseau" }), "reseau")).toBe(1);
    expect(scorePaletteItem(item({ id: "c", title: "Storage" }), "network")).toBe(0);
  });

  it("shows only always rows before anything is typed, and pinned rows always", () => {
    expect(scorePaletteItem(item({ id: "a", title: "Storage" }), "")).toBe(0);
    expect(scorePaletteItem(item({ id: "b", title: "Jobs", always: true }), " ")).toBe(1);
    expect(scorePaletteItem(item({ id: "c", title: "Plan a goal", pinned: true }), "zzz")).toBe(10);
  });
});

describe("buildPaletteSections", () => {
  it("orders sections jobs, projects, actions and drops empty ones", () => {
    const sections = buildPaletteSections(
      [
        item({ id: "settings", title: "Settings › Network", section: "actions" }),
        item({ id: "job", title: "Network rules", section: "jobs" }),
        item({ id: "other", title: "Storage", section: "projects" }),
      ],
      "net",
    );
    expect(sections.map((section) => section.id)).toEqual(["jobs", "actions"]);
  });

  it("keeps pinned actions first in their given order, then the best matches", () => {
    const sections = buildPaletteSections(
      [
        item({ id: "settings", title: "Settings › Storage" }),
        item({ id: "plan", title: "Plan a goal", pinned: true }),
        item({ id: "storage", title: "Storage tidy-up" }),
        item({ id: "template", title: "New job from a template", pinned: true }),
      ],
      "stor",
    );
    expect(sections[0].items.map((entry) => entry.id)).toEqual([
      "plan",
      "template",
      "storage",
      "settings",
    ]);
  });

  it("caps the jobs section at five", () => {
    const jobs = Array.from({ length: 8 }, (_, index) =>
      item({ id: `job${index}`, title: `Job ${index}`, section: "jobs", always: true }),
    );
    expect(buildPaletteSections(jobs, "")[0].items).toHaveLength(5);
  });
});

describe("movePaletteSelection", () => {
  const rows = [item({ id: "a", title: "A" }), item({ id: "b", title: "B" })];

  it("wraps at either end", () => {
    expect(movePaletteSelection(rows, "b", 1)).toBe("a");
    expect(movePaletteSelection(rows, "a", -1)).toBe("b");
  });

  it("starts from the first or last row when nothing is selected", () => {
    expect(movePaletteSelection(rows, null, 1)).toBe("a");
    expect(movePaletteSelection(rows, null, -1)).toBe("b");
    expect(movePaletteSelection([], null, 1)).toBeNull();
  });
});

describe("quoteGoal", () => {
  it("collapses spaces and shortens long goals", () => {
    expect(quoteGoal("  rem  ")).toBe("rem");
    expect(quoteGoal("a  b")).toBe("a b");
    expect(quoteGoal("x".repeat(60))).toHaveLength(48);
  });
});
