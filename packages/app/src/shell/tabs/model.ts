import { z } from "zod";
import { LOOKS, type Look } from "@/hooks/use-settings/storage";

const AgentTargetSchema = z.object({ kind: z.literal("agent"), agentId: z.string() });
const DraftTargetSchema = z.object({
  kind: z.literal("draft"),
  draftId: z.string(),
  /** The project folder the chat will start in, once one is picked. */
  workspaceId: z.string().nullable(),
  /** The chat whose history this one starts with. */
  historyOf: z.string().optional(),
  /** The agent to start with, for a copy of a chat. */
  setup: z
    .object({
      provider: z.string(),
      modeId: z.string().nullable(),
      model: z.string().nullable(),
      thinkingOptionId: z.string().nullable(),
    })
    .optional(),
});

type DraftTarget = z.infer<typeof DraftTargetSchema>;

const ShellTabSchema = z.object({
  id: z.string(),
  serverId: z.string(),
  target: z.discriminatedUnion("kind", [AgentTargetSchema, DraftTargetSchema]),
  pinned: z.boolean(),
  /** This tab's own look, when it does not follow the app's. */
  look: z.enum(LOOKS).optional().catch(undefined),
});

const ShellSplitSchema = z.object({
  left: z.string(),
  right: z.string(),
  /** The left side's share of the width. */
  ratio: z.number().min(0.1).max(0.9),
});

const ClosedTabSchema = z.object({ tab: ShellTabSchema, index: z.number().int() });

export const ShellTabsSchema = z.object({
  /** Pinned tabs come first. */
  tabs: z.array(ShellTabSchema),
  activeId: z.string().nullable(),
  split: ShellSplitSchema.nullable(),
  /** Most recently closed last. */
  closed: z.array(ClosedTabSchema),
});

export type ShellTab = z.infer<typeof ShellTabSchema>;
export type ShellTabTarget = ShellTab["target"];
export type ShellTabs = z.infer<typeof ShellTabsSchema>;

export const NO_TABS: ShellTabs = { tabs: [], activeId: null, split: null, closed: [] };
const CLOSED_LIMIT = 20;

export function shellTabId(serverId: string, target: ShellTabTarget): string {
  return target.kind === "agent" ? `${serverId}:${target.agentId}` : `draft:${target.draftId}`;
}

export function agentTab(serverId: string, agentId: string): ShellTab {
  const target = { kind: "agent", agentId } as const;
  return { id: shellTabId(serverId, target), serverId, target, pinned: false };
}

export function draftTab(
  serverId: string,
  draftId: string,
  workspaceId: string | null,
  from?: Pick<DraftTarget, "setup" | "historyOf">,
): ShellTab {
  const target: DraftTarget = { kind: "draft", draftId, workspaceId, ...from };
  return { id: shellTabId(serverId, target), serverId, target, pinned: false };
}

function has(state: ShellTabs, id: string): boolean {
  return state.tabs.some((tab) => tab.id === id);
}

function insertAt(tabs: readonly ShellTab[], index: number, tab: ShellTab): ShellTab[] {
  return [...tabs.slice(0, index), tab, ...tabs.slice(index)];
}

function pinnedFirst(tabs: readonly ShellTab[]): ShellTab[] {
  return [...tabs.filter((tab) => tab.pinned), ...tabs.filter((tab) => !tab.pinned)];
}

/** Shows a tab: on its own, or in the side of the split that has the focus. */
export function focusTab(state: ShellTabs, id: string): ShellTabs {
  if (!has(state, id) || state.activeId === id) return state;
  const { split } = state;
  if (!split || split.left === id || split.right === id) return { ...state, activeId: id };
  const side = split.right === state.activeId ? "right" : "left";
  return { ...state, activeId: id, split: { ...split, [side]: id } };
}

/** Focuses the tab when it is open, and otherwise opens it beside the one in front. */
export function openTab(state: ShellTabs, tab: ShellTab): ShellTabs {
  if (has(state, tab.id)) return focusTab(state, tab.id);
  const after = state.tabs.findIndex((entry) => entry.id === state.activeId);
  const tabs = insertAt(state.tabs, after < 0 ? state.tabs.length : after + 1, tab);
  return focusTab({ ...state, tabs: pinnedFirst(tabs) }, tab.id);
}

/** Closes tabs and nothing else: their agents carry on. The nearest tab left takes their place. */
export function closeTabs(state: ShellTabs, ids: readonly string[]): ShellTabs {
  const closing = new Set(ids);
  const closed = state.tabs.flatMap((tab, index) => (closing.has(tab.id) ? [{ tab, index }] : []));
  if (closed.length === 0) return state;
  const tabs = state.tabs.filter((tab) => !closing.has(tab.id));
  const from = state.tabs.findIndex((tab) => tab.id === state.activeId);
  const left = state.tabs.slice(0, Math.max(from, 0)).findLast((tab) => !closing.has(tab.id));
  const right = state.tabs.slice(Math.max(from, 0)).find((tab) => !closing.has(tab.id));
  let activeId = state.activeId;
  let split = state.split;
  if (split && (closing.has(split.left) || closing.has(split.right))) {
    const kept = [split.left, split.right].find((id) => !closing.has(id));
    split = null;
    activeId = kept ?? activeId;
  }
  if (!activeId || closing.has(activeId)) activeId = right?.id ?? left?.id ?? null;
  return { tabs, activeId, split, closed: [...state.closed, ...closed].slice(-CLOSED_LIMIT) };
}

/** Gives a tab its own look, or with null lets it follow the app's again. */
export function setTabLook(state: ShellTabs, id: string, look: Look | null): ShellTabs {
  return {
    ...state,
    tabs: state.tabs.map((tab) => (tab.id === id ? { ...tab, look: look ?? undefined } : tab)),
  };
}

/** The tabs "Close other tabs" and "Close tabs to the right" close. Pinned ones stay. */
export function tabsBeside(state: ShellTabs, id: string, which: "others" | "right"): string[] {
  const index = state.tabs.findIndex((tab) => tab.id === id);
  return state.tabs
    .filter((tab, i) => !tab.pinned && (which === "others" ? i !== index : i > index))
    .map((tab) => tab.id);
}

export function reopenClosedTab(state: ShellTabs): ShellTabs {
  const last = state.closed.at(-1);
  if (!last) return state;
  const closed = state.closed.slice(0, -1);
  if (has(state, last.tab.id)) return reopenClosedTab({ ...state, closed });
  const tabs = pinnedFirst(insertAt(state.tabs, last.index, last.tab));
  return focusTab({ ...state, tabs, closed }, last.tab.id);
}

export function togglePinned(state: ShellTabs, id: string): ShellTabs {
  const tabs = state.tabs.map((tab) => (tab.id === id ? { ...tab, pinned: !tab.pinned } : tab));
  return { ...state, tabs: pinnedFirst(tabs) };
}

export function reorderTabs(state: ShellTabs, ids: readonly string[]): ShellTabs {
  const place = new Map(ids.map((id, index) => [id, index]));
  const at = (tab: ShellTab) => place.get(tab.id) ?? ids.length;
  return { ...state, tabs: pinnedFirst([...state.tabs].sort((a, b) => at(a) - at(b))) };
}

/** Puts a tab on the right of the one in front. The one in front goes beside its neighbour. */
export function splitWith(state: ShellTabs, id: string): ShellTabs {
  const { activeId } = state;
  if (!activeId || !has(state, id)) return state;
  if (id !== activeId) {
    const ratio = state.split?.ratio ?? 0.5;
    const left = state.split?.left === id ? state.split.right : activeId;
    return { ...state, activeId: id, split: { left, right: id, ratio } };
  }
  if (state.split) return state;
  const index = state.tabs.findIndex((tab) => tab.id === id);
  const neighbour = state.tabs[index + 1] ?? state.tabs[index - 1];
  if (!neighbour) return state;
  return { ...state, split: { left: id, right: neighbour.id, ratio: 0.5 } };
}

export function endSplit(state: ShellTabs): ShellTabs {
  return state.split ? { ...state, split: null } : state;
}

export function resizeSplit(state: ShellTabs, ratio: number): ShellTabs {
  if (!state.split) return state;
  return { ...state, split: { ...state.split, ratio: Math.min(0.8, Math.max(0.2, ratio)) } };
}

/** Points a tab at something else in place, as when a new chat's first message starts its agent. */
export function retargetTab(state: ShellTabs, id: string, target: ShellTabTarget): ShellTabs {
  const tab = state.tabs.find((entry) => entry.id === id);
  if (!tab) return state;
  const nextId = shellTabId(tab.serverId, target);
  const swap = (entry: string) => (entry === id ? nextId : entry);
  const moved = { ...tab, id: nextId, target };
  const others = nextId === id ? state.tabs : state.tabs.filter((entry) => entry.id !== nextId);
  const split = state.split && {
    ...state.split,
    left: swap(state.split.left),
    right: swap(state.split.right),
  };
  return {
    ...state,
    tabs: others.map((entry) => (entry.id === id ? moved : entry)),
    activeId: state.activeId && swap(state.activeId),
    split: split && split.left === split.right ? null : split,
  };
}

export function tabAtOffset(state: ShellTabs, offset: 1 | -1): string | null {
  const { tabs } = state;
  if (tabs.length === 0) return null;
  const index = tabs.findIndex((tab) => tab.id === state.activeId);
  if (index < 0) return (offset === 1 ? tabs[0] : tabs[tabs.length - 1]).id;
  return tabs[(index + offset + tabs.length) % tabs.length].id;
}

/** The tab Alt and a digit go to. Nine is always the last one, as in a browser. */
export function tabAtDigit(state: ShellTabs, digit: number): string | null {
  return (digit === 9 ? state.tabs.at(-1) : state.tabs[digit - 1])?.id ?? null;
}

/** Drops what a stored state can no longer mean, such as a split with a side missing. */
export function settleTabs(state: ShellTabs): ShellTabs {
  const split =
    state.split && has(state, state.split.left) && has(state, state.split.right)
      ? state.split
      : null;
  const activeId = state.activeId && has(state, state.activeId) ? state.activeId : null;
  return { ...state, tabs: pinnedFirst(state.tabs), split, activeId };
}
