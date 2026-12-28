/** The roles every Terminal colour set fills. Text roles read at 4.5 to 1 on every surface. */
export interface TerminalPalette {
  window: string;
  bars: string;
  panel: string;
  line: string;
  selected: string;
  hover: string;
  text: string;
  muted: string;
  faint: string;
  accent: string;
  agent: string;
  green: string;
  amber: string;
  red: string;
  purple: string;
  cyan: string;
}

export const TERMINAL_COLORS = ["night", "phosphor", "paper"] as const;
export type TerminalColors = (typeof TERMINAL_COLORS)[number];
export type DarkTerminalColors = Exclude<TerminalColors, "paper">;

export const TERMINAL_PALETTES: Record<TerminalColors, TerminalPalette> = {
  night: {
    window: "#0d0f14",
    bars: "#11141b",
    panel: "#141821",
    line: "#222734",
    selected: "#1b2030",
    hover: "#181c27",
    text: "#e4e8f1",
    muted: "#9aa3b5",
    faint: "#848da1",
    accent: "#8fb4ff",
    agent: "#ef6ee0",
    green: "#5fd39a",
    amber: "#ffc46a",
    red: "#ff8a8a",
    purple: "#c78bff",
    cyan: "#6fd3e0",
  },
  phosphor: {
    window: "#0b0d0a",
    bars: "#0f120e",
    panel: "#131712",
    line: "#263024",
    selected: "#1b2419",
    hover: "#161c15",
    text: "#d3f0cc",
    muted: "#97b592",
    faint: "#82a07d",
    accent: "#9be08f",
    agent: "#e6d98a",
    green: "#7fd7c4",
    amber: "#f2c063",
    red: "#ff9484",
    purple: "#cbb2ff",
    cyan: "#8fd9e6",
  },
  paper: {
    window: "#f4f3ef",
    bars: "#eceae4",
    panel: "#efeee8",
    line: "#d7d4ca",
    selected: "#e3e0d7",
    hover: "#e8e6de",
    text: "#22242a",
    muted: "#50535c",
    faint: "#5b5e67",
    accent: "#2c55c0",
    agent: "#98249f",
    green: "#17663b",
    amber: "#744b00",
    red: "#a4321f",
    purple: "#6d35ad",
    cyan: "#0e5f70",
  },
};
