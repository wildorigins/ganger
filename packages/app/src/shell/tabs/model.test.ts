import { describe, expect, test } from "vitest";
import {
  agentTab,
  closeTabs,
  draftTab,
  focusTab,
  NO_TABS,
  openTab,
  reopenClosedTab,
  reorderTabs,
  retargetTab,
  setTabLook,
  settleTabs,
  splitWith,
  tabAtDigit,
  tabAtOffset,
  tabsBeside,
  togglePinned,
  type ShellTabs,
} from "./model";

const id = (name: string) => `s:${name}`;
const open = (...names: string[]) =>
  names.reduce<ShellTabs>((state, name) => openTab(state, agentTab("s", name)), NO_TABS);
const names = (state: ShellTabs) => state.tabs.map((tab) => tab.id.replace("s:", ""));

describe("shell tabs", () => {
  test("gives one tab its own look, and hands it back to the app's", () => {
    const own = setTabLook(open("a", "b"), id("a"), "chat");
    expect(own.tabs.map((tab) => tab.look)).toEqual(["chat", undefined]);
    expect(setTabLook(own, id("a"), null).tabs[0]?.look).toBeUndefined();
  });

  test("opens beside the tab in front, and only once", () => {
    let state = focusTab(open("a", "b", "c"), id("a"));
    state = openTab(state, agentTab("s", "d"));
    expect(names(state)).toEqual(["a", "d", "b", "c"]);
    state = openTab(state, agentTab("s", "c"));
    expect(names(state)).toEqual(["a", "d", "b", "c"]);
    expect(state.activeId).toBe(id("c"));
  });

  test("closing shows the nearest tab, and reopening puts each back where it was", () => {
    const state = focusTab(open("a", "b", "c"), id("b"));
    const closed = closeTabs(state, [id("b")]);
    expect(closed.activeId).toBe(id("c"));
    expect(closeTabs(closed, [id("c")]).activeId).toBe(id("a"));
    const back = reopenClosedTab(reopenClosedTab(closeTabs(closed, [id("a")])));
    expect(names(back)).toEqual(["a", "b", "c"]);
    expect(back.activeId).toBe(id("b"));
    expect(reopenClosedTab(back)).toBe(back);
  });

  test("closes the others and those to the right, but never pinned tabs", () => {
    const state = togglePinned(open("a", "b", "c", "d"), id("d"));
    expect(names(state)).toEqual(["d", "a", "b", "c"]);
    expect(tabsBeside(state, id("b"), "others")).toEqual([id("a"), id("c")]);
    expect(tabsBeside(state, id("a"), "right")).toEqual([id("b"), id("c")]);
  });

  test("dragging cannot take a tab past the pinned ones", () => {
    const state = togglePinned(open("a", "b", "c"), id("a"));
    expect(names(reorderTabs(state, [id("c"), id("a"), id("b")]))).toEqual(["a", "c", "b"]);
  });

  test("a split keeps its other side when a tab is chosen, and ends when a side closes", () => {
    let state = splitWith(focusTab(open("a", "b", "c"), id("a")), id("b"));
    expect(state.split).toMatchObject({ left: id("a"), right: id("b") });
    state = focusTab(state, id("c"));
    expect(state.split).toMatchObject({ left: id("a"), right: id("c") });
    state = closeTabs(state, [id("c")]);
    expect(state.split).toBeNull();
    expect(state.activeId).toBe(id("a"));
    expect(splitWith(open("only"), id("only")).split).toBeNull();
  });

  test("a new chat becomes its agent's tab in place", () => {
    const draft = draftTab("s", "d1", "w");
    const state = splitWith(openTab(open("a"), draft), id("a"));
    const next = retargetTab(state, draft.id, { kind: "agent", agentId: "new" });
    expect(names(next)).toEqual(["a", "new"]);
    expect(next.split).toMatchObject({ left: id("new"), right: id("a") });
    const same = retargetTab(state, draft.id, { kind: "agent", agentId: "a" });
    expect(names(same)).toEqual(["a"]);
    expect(same.split).toBeNull();
  });

  test("steps round the ends, and nine is the last tab", () => {
    const state = open("a", "b", "c");
    expect(tabAtOffset(state, 1)).toBe(id("a"));
    expect(tabAtOffset(focusTab(state, id("a")), -1)).toBe(id("c"));
    expect(tabAtDigit(state, 2)).toBe(id("b"));
    expect(tabAtDigit(state, 9)).toBe(id("c"));
    expect(tabAtDigit(state, 7)).toBeNull();
  });

  test("drops a stored split whose side is gone", () => {
    const state = { ...open("a"), split: { left: id("a"), right: id("gone"), ratio: 0.5 } };
    expect(settleTabs(state).split).toBeNull();
  });
});
