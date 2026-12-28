export interface AnsiSegment {
  text: string;
  /** One of the terminal's sixteen, by number, or an exact colour. */
  color?: number | string;
  bold?: boolean;
  dim?: boolean;
}

type Style = Omit<AnsiSegment, "text">;

// Colours and links are kept or dropped; every other sequence moves a cursor nobody has here.
const ESC = "\\u001b";
const SEQUENCE = new RegExp(
  `${ESC}(?:\\[([0-9;:?]*)([A-Za-z])|\\][^\\u0007${ESC}]*(?:\\u0007|${ESC}\\\\)|[()][A-Z0-9]|[=>])`,
  "g",
);

const CUBE = [0, 95, 135, 175, 215, 255];

function paletteColor(index: number): number | string {
  if (index < 16) return index;
  if (index >= 232) {
    const level = 8 + (index - 232) * 10;
    return `rgb(${level}, ${level}, ${level})`;
  }
  const cube = index - 16;
  const [red, green, blue] = [Math.floor(cube / 36), Math.floor(cube / 6) % 6, cube % 6];
  return `rgb(${CUBE[red]}, ${CUBE[green]}, ${CUBE[blue]})`;
}

/** Reads the colour after 38 or 48 and says how many codes it took. */
function readExtendedColor(codes: number[], at: number): { color?: number | string; used: number } {
  if (codes[at] === 5) return { color: paletteColor(codes[at + 1] ?? 0), used: 2 };
  if (codes[at] !== 2) return { used: 0 };
  const [red = 0, green = 0, blue = 0] = codes.slice(at + 1, at + 4);
  return { color: `rgb(${red}, ${green}, ${blue})`, used: 4 };
}

function applyCode(style: Style, code: number): void {
  if (code === 0) {
    delete style.color;
    delete style.bold;
    delete style.dim;
  } else if (code === 1) style.bold = true;
  else if (code === 2) style.dim = true;
  else if (code === 22) {
    delete style.bold;
    delete style.dim;
  } else if (code >= 30 && code <= 37) style.color = code - 30;
  else if (code >= 90 && code <= 97) style.color = code - 90 + 8;
  else if (code === 39) delete style.color;
}

function applyCodes(style: Style, parameters: string): Style {
  const codes = parameters.split(/[;:]/).map(Number);
  const next = { ...style };
  for (let at = 0; at < codes.length; at += 1) {
    const code = codes[at] ?? 0;
    if (code === 38 || code === 48) {
      const { color, used } = readExtendedColor(codes, at + 1);
      if (code === 38 && color !== undefined) next.color = color;
      at += used;
    } else {
      applyCode(next, code);
    }
  }
  return next;
}

/** Splits what a command printed into runs of one colour and weight. */
export function parseAnsi(text: string): AnsiSegment[] {
  const segments: AnsiSegment[] = [];
  let style: Style = {};
  let from = 0;
  const push = (to: number) => {
    if (to > from) segments.push({ text: text.slice(from, to), ...style });
  };
  for (const match of text.matchAll(SEQUENCE)) {
    push(match.index);
    from = match.index + match[0].length;
    if (match[2] === "m") style = applyCodes(style, match[1] ?? "");
  }
  push(text.length);
  return segments;
}

export function stripAnsi(text: string): string {
  return text.replace(SEQUENCE, "");
}
