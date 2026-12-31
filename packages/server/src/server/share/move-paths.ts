/** Text the provider signed or encrypted. Changing a character of it makes the chat unusable. */
const SEALED_KEYS = new Set(["thinking", "signature", "encrypted_content", "data"]);

export interface PathMove {
  from: string;
  to: string;
}

/** Whether what follows a path could still be part of the same name, as in `/shop` and `/shop-2`. */
function continuesName(next: string): boolean {
  return /[\p{L}\p{N}_.-]/u.test(next);
}

export function movePathsInText(text: string, moves: readonly PathMove[]): string {
  let result = "";
  let at = 0;
  while (at < text.length) {
    const start = at;
    const [found] = moves
      .map((move) => ({ index: text.indexOf(move.from, start), move }))
      .filter((match) => match.index !== -1)
      .toSorted((a, b) => a.index - b.index || b.move.from.length - a.move.from.length);
    if (!found) break;
    const end = found.index + found.move.from.length;
    // A full stop ends a sentence more often than it starts an extension.
    const after = text.slice(end, end + 2);
    const sentenceEnd = after[0] === "." && !/[\p{L}\p{N}]/u.test(after[1] ?? "");
    const partial = after !== "" && continuesName(after[0]!) && !sentenceEnd;
    result += text.slice(at, found.index) + (partial ? found.move.from : found.move.to);
    at = end;
  }
  return result + text.slice(at);
}

export function movePathsInValue(value: unknown, moves: readonly PathMove[], key = ""): unknown {
  if (typeof value === "string") {
    return SEALED_KEYS.has(key) ? value : movePathsInText(value, moves);
  }
  if (Array.isArray(value)) return value.map((entry) => movePathsInValue(entry, moves, key));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([name, entry]) => [
        movePathsInText(name, moves),
        movePathsInValue(entry, moves, name),
      ]),
    );
  }
  return value;
}

/** One record per line; a line that names none of the folders is kept byte for byte. */
export function movePathsInLine(line: string, moves: readonly PathMove[]): string {
  if (!moves.some((move) => line.includes(JSON.stringify(move.from).slice(1, -1)))) return line;
  try {
    return JSON.stringify(movePathsInValue(JSON.parse(line), moves));
  } catch {
    return line;
  }
}
