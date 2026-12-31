import type { ParsedDiffFile } from "@ganger/protocol/messages";
import { buildNumberedDiffHunks } from "@/utils/diff-layout";

export type ReviewSide = "old" | "new";

export interface ReviewLineRow {
  kind: "line";
  key: string;
  type: "add" | "remove" | "context";
  oldLineNumber: number | null;
  newLineNumber: number | null;
  content: string;
  /** Where a comment on this line is kept: the new side, or the old one for a removed line. */
  side: ReviewSide;
  lineNumber: number;
}

export interface ReviewHunkRow {
  kind: "hunk";
  key: string;
  label: string;
}

export type ReviewRow = ReviewLineRow | ReviewHunkRow;

export interface DiffTotals {
  files: number;
  additions: number;
  deletions: number;
}

export function diffTotals(files: readonly ParsedDiffFile[]): DiffTotals {
  return files.reduce<DiffTotals>(
    (totals, file) => ({
      files: totals.files + 1,
      additions: totals.additions + file.additions,
      deletions: totals.deletions + file.deletions,
    }),
    { files: 0, additions: 0, deletions: 0 },
  );
}

export function fileName(path: string): string {
  return path.split("/").findLast(Boolean) ?? path;
}

/**
 * What a hunk header says about where it is: the function git found above it, by name when it
 * has one ("@@ -31,4 +31,4 @@ export function formatPrice(" reads "formatPrice").
 */
export function hunkLabel(header: string): string {
  const context = header.replace(/^@@[^@]*@@/, "").trim();
  if (!context) return "";
  const named = context.match(/([A-Za-z_$][\w$]*)\s*(?:=\s*(?:async\s*)?)?\(/);
  return named?.[1] ?? context;
}

function rowFromLine(input: {
  key: string;
  type: "add" | "remove" | "context";
  oldLineNumber: number | null;
  newLineNumber: number | null;
  content: string;
}): ReviewLineRow | null {
  const onNew = input.newLineNumber !== null;
  const lineNumber = onNew ? input.newLineNumber : input.oldLineNumber;
  if (lineNumber === null) return null;
  return { kind: "line", ...input, side: onNew ? "new" : "old", lineNumber };
}

/** The changed lines with their context, a marked break between hunks. */
export function buildChangeRows(file: ParsedDiffFile): ReviewRow[] {
  const rows: ReviewRow[] = [];
  for (const hunk of buildNumberedDiffHunks(file)) {
    if (hunk.hunkIndex > 0) {
      rows.push({
        kind: "hunk",
        key: `${file.path}:hunk:${hunk.hunkIndex}`,
        label: hunkLabel(hunk.hunkHeader),
      });
    }
    for (const line of hunk.lines) {
      if (line.line.type === "header") continue;
      const row = rowFromLine({
        key: line.key,
        type: line.line.type,
        oldLineNumber: line.oldLineNumber,
        newLineNumber: line.newLineNumber,
        content: line.line.content,
      });
      if (row) rows.push(row);
    }
  }
  return rows;
}

/**
 * The whole new file with the removed lines put back where they were, so a reviewer reads the
 * change in place. Line numbers outside the hunks follow from the offset the hunks before add.
 */
export function buildWholeFileRows(file: ParsedDiffFile, content: string): ReviewRow[] {
  const lines = content.split("\n");
  if (lines.at(-1) === "") lines.pop();
  const changed = buildChangeRows(file).filter((row): row is ReviewLineRow => row.kind === "line");
  const rows: ReviewRow[] = [];
  let newLine = 1;
  let offset = 0;
  let cursor = 0;
  const pushContext = (untilNewLine: number) => {
    while (newLine < untilNewLine && newLine <= lines.length) {
      rows.push({
        kind: "line",
        key: `${file.path}:whole:${newLine}`,
        type: "context",
        oldLineNumber: newLine - offset,
        newLineNumber: newLine,
        content: lines[newLine - 1] ?? "",
        side: "new",
        lineNumber: newLine,
      });
      newLine += 1;
    }
  };
  while (cursor < changed.length) {
    const row = changed[cursor];
    pushContext(row.newLineNumber ?? (row.oldLineNumber ?? 0) + offset);
    rows.push(row);
    if (row.type === "add") offset += 1;
    if (row.type === "remove") offset -= 1;
    if (row.newLineNumber !== null) newLine = row.newLineNumber + 1;
    cursor += 1;
  }
  pushContext(lines.length + 1);
  return rows;
}
