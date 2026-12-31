import { describe, expect, it } from "vitest";
import type { AgentTimelineItem } from "@ganger/protocol/agent-types";
import { JOB_LABELS } from "@ganger/protocol/jobs";
import { readAttempt } from "@ganger/protocol/board";
import {
  buildAttemptFacts,
  excerptFromDiff,
  suggestAttempt,
  type AttemptFacts,
} from "@/board/compare-model";

const items: AgentTimelineItem[] = [
  { type: "user_message", text: "Fix the flaky login test" },
  {
    type: "tool_call",
    callId: "c1",
    name: "Bash",
    status: "completed",
    error: null,
    detail: { type: "shell", command: "npx playwright test", output: "3 failed\n109 passed" },
  },
  {
    type: "tool_call",
    callId: "c2",
    name: "Bash",
    status: "completed",
    error: null,
    detail: { type: "shell", command: "npx playwright test", output: "112 passed (40s)" },
  },
  {
    type: "assistant_message",
    text: "The test clicked **Sign in** before the form had loaded.\n\nDetails follow.",
  },
];

const files = [
  {
    path: "tests/helpers.ts",
    additions: 2,
    deletions: 1,
    hunks: [{ lines: [{ type: "add" as const, content: "x" }] }],
  },
  {
    path: "tests/login.spec.ts",
    additions: 16,
    deletions: 5,
    hunks: [
      {
        lines: [
          { type: "context" as const, content: "test('signs in', async () => {" },
          { type: "remove" as const, content: "  await page.click('#sign-in');" },
          { type: "add" as const, content: "  await page.getByRole('form').waitFor();   " },
          { type: "add" as const, content: "  await page.getByRole('button').click();" },
          { type: "context" as const, content: "});" },
          { type: "add" as const, content: "// later" },
        ],
      },
    ],
  },
];

describe("compare model", () => {
  it("reads the attempt's summary, size, tests and an excerpt", () => {
    expect(buildAttemptFacts({ files, items })).toEqual({
      summary: "The test clicked Sign in before the form had loaded.",
      filesChanged: 2,
      added: 18,
      removed: 6,
      tests: { passed: 112, failed: 0 },
      excerpt:
        "  await page.getByRole('form').waitFor();\n  await page.getByRole('button').click();",
    });
    expect(excerptFromDiff([])).toBeNull();
  });

  it("knows the attempts by their labels", () => {
    expect(readAttempt({ [JOB_LABELS.attemptGroup]: "g1", [JOB_LABELS.attempt]: "B" })).toEqual({
      group: "g1",
      letter: "B",
    });
    expect(
      readAttempt({ [JOB_LABELS.attemptGroup]: "g1", [JOB_LABELS.attempt]: "kept" }),
    ).toBeNull();
  });

  it("suggests the attempt with fewer failures", () => {
    const facts = (failed: number, passed: number): AttemptFacts => ({
      summary: null,
      filesChanged: 1,
      added: 1,
      removed: 0,
      tests: { passed, failed },
      excerpt: null,
    });
    expect(suggestAttempt({ A: facts(0, 112), B: facts(1, 111) })).toBe("A");
    expect(suggestAttempt({ A: facts(0, 100), B: facts(0, 112) })).toBe("B");
    expect(suggestAttempt({ A: facts(0, 112), B: facts(0, 112) })).toBeNull();
    expect(suggestAttempt({ A: facts(0, 112) })).toBeNull();
  });
});
