import { describe, expect, it } from "vitest";
import type { AgentTimelineItem } from "@ganger/protocol/agent-types";
import type { ParsedDiffFile } from "@ganger/protocol/messages";
import {
  buildReviewChecks,
  classifyCheckCommand,
  findReviewer,
  firstSentence,
  latestAssistantText,
  parsePassedCount,
  plainSummary,
  readProjectCheckResults,
} from "@ganger/protocol/job-review";
import {
  buildChangeRows,
  buildWholeFileRows,
  diffTotals,
  hunkLabel,
  type ReviewLineRow,
} from "./model";

const basket: ParsedDiffFile = {
  path: "src/basket.ts",
  isNew: false,
  isDeleted: false,
  additions: 2,
  deletions: 2,
  hunks: [
    {
      oldStart: 2,
      oldCount: 3,
      newStart: 2,
      newCount: 3,
      lines: [
        { type: "header", content: "@@ -2,3 +2,3 @@" },
        { type: "context", content: "  let total = 0;" },
        { type: "remove", content: "  total += price * 100;" },
        { type: "add", content: "  total += pence;" },
        { type: "context", content: "  return total;" },
      ],
    },
    {
      oldStart: 8,
      oldCount: 2,
      newStart: 8,
      newCount: 2,
      lines: [
        { type: "header", content: "@@ -8,2 +8,2 @@ export function formatPrice(pence: number) {" },
        { type: "remove", content: "  const pounds = Math.round(pence) / 100;" },
        { type: "add", content: "  const pounds = pence / 100;" },
        { type: "context", content: "  return pounds;" },
      ],
    },
  ],
};

function lineRows(rows: ReturnType<typeof buildChangeRows>): ReviewLineRow[] {
  return rows.filter((row): row is ReviewLineRow => row.kind === "line");
}

describe("diff rows", () => {
  it("adds up the files and lines", () => {
    expect(diffTotals([basket, { ...basket, additions: 9, deletions: 0 }])).toEqual({
      files: 2,
      additions: 11,
      deletions: 2,
    });
  });

  it("names the function a hunk sits in", () => {
    expect(hunkLabel("@@ -31,4 +31,4 @@ export function formatPrice(pence: number) {")).toBe(
      "formatPrice",
    );
    expect(hunkLabel("@@ -1,2 +1,2 @@ const roundToPence = (value) =>")).toBe("roundToPence");
    expect(hunkLabel("@@ -1,2 +1,2 @@ class Basket")).toBe("class Basket");
    expect(hunkLabel("@@ -1,2 +1,2 @@")).toBe("");
  });

  it("numbers the changed lines and marks the break before the second hunk", () => {
    const rows = buildChangeRows(basket);
    expect(rows.map((row) => (row.kind === "hunk" ? `@@ ${row.label}` : row.type))).toEqual([
      "context",
      "remove",
      "add",
      "context",
      "@@ formatPrice",
      "remove",
      "add",
      "context",
    ]);
    const lines = lineRows(rows);
    expect(lines[1]).toMatchObject({ oldLineNumber: 3, newLineNumber: null, side: "old" });
    expect(lines[2]).toMatchObject({ oldLineNumber: null, newLineNumber: 3, side: "new" });
  });

  it("puts the removed lines back into the whole file", () => {
    const content = [
      "export function basketTotal() {",
      "  let total = 0;",
      "  total += pence;",
      "  return total;",
      "}",
      "",
      "export function formatPrice(pence: number) {",
      "  const pounds = pence / 100;",
      "  return pounds;",
      "}",
      "",
    ].join("\n");
    const rows = lineRows(buildWholeFileRows(basket, content));
    expect(rows.map((row) => `${row.oldLineNumber ?? ""}/${row.newLineNumber ?? ""}`)).toEqual([
      "1/1",
      "2/2",
      "3/",
      "/3",
      "4/4",
      "5/5",
      "6/6",
      "7/7",
      "8/",
      "/8",
      "9/9",
      "10/10",
    ]);
    expect(rows[2].content).toBe("  total += price * 100;");
  });
});

function shellStatus(exitCode: number | null, running: boolean): string {
  if (running) return "running";
  return exitCode === 0 ? "completed" : "failed";
}

function shell(command: string, exitCode: number | null, output = "", running = false) {
  return {
    type: "tool_call",
    callId: command,
    name: "Bash",
    status: shellStatus(exitCode, running),
    error: null,
    detail: { type: "shell", command, exitCode, output },
  } as unknown as AgentTimelineItem;
}

describe("checks", () => {
  it("knows test, type and lint commands", () => {
    expect(classifyCheckCommand("npm test")).toBe("tests");
    expect(classifyCheckCommand("npx vitest run src")).toBe("tests");
    expect(classifyCheckCommand("npm run typecheck")).toBe("types");
    expect(classifyCheckCommand("npx tsc --noEmit")).toBe("types");
    expect(classifyCheckCommand("npm run lint")).toBe("lint");
    expect(classifyCheckCommand("ruff check .")).toBe("lint");
    expect(classifyCheckCommand("git status")).toBeNull();
  });

  it("reads how many tests passed", () => {
    expect(parsePassedCount(" Tests  118 passed (118)")).toBe(118);
    expect(parsePassedCount("==== 12 passed, 1 skipped in 0.3s ====")).toBe(12);
    expect(parsePassedCount("  4 passing (20ms)")).toBe(4);
    expect(parsePassedCount("all good")).toBeNull();
  });

  it("reads the project's checks Ganger ran on the job", () => {
    expect(
      readProjectCheckResults({
        "ganger-checks-results": JSON.stringify([
          { name: "Tests", state: "passed", passed: 118 },
          { name: "Types", state: "failed" },
          { name: "", state: "passed" },
          { name: "Lint", state: "unknown" },
        ]),
      }),
    ).toEqual([
      { kind: "project", name: "Tests", state: "passed", passed: 118 },
      { kind: "project", name: "Types", state: "failed", passed: null },
    ]);
    expect(readProjectCheckResults({ "ganger-checks-results": "not json" })).toBeNull();
    expect(readProjectCheckResults({})).toBeNull();
  });

  it("reports the last run of each check", () => {
    const checks = buildReviewChecks([
      shell("npm test", 1, "Tests 3 failed"),
      shell("npm run lint", 0),
      shell("npm test", 0, "Tests  118 passed (118)"),
      shell("npx tsc --noEmit", 2),
    ]);
    expect(checks).toEqual([
      { kind: "tests", state: "passed", passed: 118 },
      { kind: "types", state: "failed", passed: null },
      { kind: "lint", state: "passed", passed: null },
    ]);
  });

  it("shows a check that is still running, and skips one with no exit status", () => {
    expect(
      buildReviewChecks([shell("npm run lint", null), shell("npm test", null, "", true)]),
    ).toEqual([{ kind: "tests", state: "running", passed: null }]);
  });
});

describe("summary text", () => {
  it("strips markdown and keeps paragraphs", () => {
    expect(plainSummary("## Done\n\nPrices are **kept** in `pence`.\n\n- Added 3 tests")).toBe(
      "Done\nPrices are kept in pence.\nAdded 3 tests",
    );
    expect(plainSummary("_(all done)_ and round_to_pence stays")).toBe(
      "(all done) and round_to_pence stays",
    );
  });

  it("joins the last run of assistant chunks", () => {
    const items = [
      { type: "assistant_message", text: "old" },
      { type: "user_message", text: "again" },
      { type: "assistant_message", text: "Prices are " },
      { type: "assistant_message", text: "in pence." },
    ] as unknown as AgentTimelineItem[];
    expect(latestAssistantText(items)).toBe("Prices are in pence.");
  });

  it("gives a reviewer's first sentence in lower case after the colon", () => {
    expect(firstSentence("Looks right. One nit about naming.")).toBe("looks right");
    expect(firstSentence("CI is green")).toBe("CI is green");
  });

  it("finds the newest reviewer the job started", () => {
    const agents = [
      { id: "a", parentAgentId: "job", title: "Review the basket fix", createdAt: new Date(1) },
      { id: "b", parentAgentId: "job", title: "Write docs", createdAt: new Date(3) },
      { id: "c", parentAgentId: "job", title: "Reviewer", createdAt: new Date(2) },
      { id: "d", parentAgentId: "other", title: "Review", createdAt: new Date(4) },
    ];
    expect(findReviewer(agents, "job")?.id).toBe("c");
  });
});
