import type { AgentAttachment, ParsedDiffFile } from "@ganger/protocol/messages";
import { clip } from "./phone-types.js";

export interface PhoneFile {
  path: string;
  added: number;
  removed: number;
  status: "added" | "deleted" | "modified" | "renamed";
}

export interface PhoneDiffLine {
  kind: "context" | "add" | "del" | "hunk";
  old: number | null;
  new: number | null;
  text: string;
}

export interface PhoneComment {
  path: string;
  line: number;
  side: "new" | "old";
  quote: string;
  text: string;
}

type ReviewAttachment = Extract<AgentAttachment, { type: "review" }>;
type ReviewComment = ReviewAttachment["comments"][number];
type ReviewLine = ReviewComment["context"]["targetLine"];

const MAX_LINES = 5000;
const MAX_BYTES = 700 * 1024;
const LINE_LIMIT = 2000;
const CONTEXT_RADIUS = 3;

function statusOf(file: ParsedDiffFile): PhoneFile["status"] {
  if (file.isNew) return "added";
  if (file.isDeleted) return "deleted";
  return file.oldPath && file.oldPath !== file.path ? "renamed" : "modified";
}

export function phoneFiles(files: readonly ParsedDiffFile[]): PhoneFile[] {
  return files.map((file) => ({
    path: file.path,
    added: file.additions,
    removed: file.deletions,
    status: statusOf(file),
  }));
}

interface NumberedHunk {
  header: string;
  lines: ReviewLine[];
}

function numbered(file: ParsedDiffFile): NumberedHunk[] {
  return file.hunks.map((hunk) => {
    let oldLine = hunk.oldStart;
    let newLine = hunk.newStart;
    const lines: ReviewLine[] = [];
    let header = `@@ -${hunk.oldStart},${hunk.oldCount} +${hunk.newStart},${hunk.newCount} @@`;
    for (const { type, content } of hunk.lines) {
      if (type === "header") {
        header = content;
        continue;
      }
      lines.push({
        type,
        content,
        oldLineNumber: type === "add" ? null : oldLine,
        newLineNumber: type === "remove" ? null : newLine,
      });
      if (type !== "add") oldLine += 1;
      if (type !== "remove") newLine += 1;
    }
    return { header, lines };
  });
}

const KINDS = { add: "add", remove: "del", context: "context" } as const;

export function phoneDiff(file: ParsedDiffFile): { lines: PhoneDiffLine[]; truncated: boolean } {
  const lines: PhoneDiffLine[] = [];
  let bytes = 0;
  const push = (line: PhoneDiffLine): boolean => {
    bytes += Buffer.byteLength(JSON.stringify(line)) + 1;
    if (lines.length >= MAX_LINES || bytes > MAX_BYTES) return false;
    lines.push(line);
    return true;
  };
  for (const { header, lines: hunk } of numbered(file)) {
    if (!push({ kind: "hunk", old: null, new: null, text: clip(header, LINE_LIMIT) })) {
      return { lines, truncated: true };
    }
    for (const line of hunk) {
      const fits = push({
        kind: KINDS[line.type],
        old: line.oldLineNumber,
        new: line.newLineNumber,
        text: clip(line.content, LINE_LIMIT),
      });
      if (!fits) return { lines, truncated: true };
    }
  }
  return { lines, truncated: file.status === "too_large" };
}

/** The line a comment is on, with the lines around it. */
function contextFor(file: ParsedDiffFile | undefined, comment: PhoneComment) {
  const isLine = (line: ReviewLine) =>
    (comment.side === "old" ? line.oldLineNumber : line.newLineNumber) === comment.line;
  for (const { header, lines } of file ? numbered(file) : []) {
    const at = lines.findIndex(isLine);
    // The agent may have changed the file since the phone read it. Then the quote says more.
    if (at === -1 || lines[at]!.content.trim() !== comment.quote.trim()) continue;
    return {
      hunkHeader: header,
      targetLine: lines[at]!,
      lines: lines.slice(Math.max(0, at - CONTEXT_RADIUS), at + CONTEXT_RADIUS + 1),
    };
  }
  const targetLine: ReviewLine = {
    type: comment.side === "old" ? "remove" : "context",
    content: comment.quote,
    oldLineNumber: comment.side === "old" ? comment.line : null,
    newLineNumber: comment.side === "new" ? comment.line : null,
  };
  return { hunkHeader: "", targetLine, lines: [targetLine] };
}

export function reviewAttachment(input: {
  cwd: string;
  baseRef: string | null;
  files: readonly ParsedDiffFile[];
  comments: readonly PhoneComment[];
}): ReviewAttachment {
  return {
    type: "review",
    mimeType: "application/ganger-review",
    cwd: input.cwd,
    mode: "all",
    baseRef: input.baseRef,
    comments: input.comments.map((comment) => ({
      filePath: comment.path,
      side: comment.side,
      lineNumber: comment.line,
      body: comment.text,
      context: contextFor(
        input.files.find((file) => file.path === comment.path),
        comment,
      ),
    })),
  };
}
