import { describe, expect, it } from "vitest";
import { JOB_LABELS } from "@ganger/protocol/jobs";
import { attemptLabels, firstPrompt, pickSecondAttemptProvider } from "@/board/attempts";

describe("second attempts", () => {
  it("picks another agent, the preferred one first", () => {
    expect(pickSecondAttemptProvider("claude", ["claude", "codex", "opencode"], ["codex"])).toBe(
      "codex",
    );
    expect(pickSecondAttemptProvider("claude", ["claude", "opencode"], ["codex"])).toBe("opencode");
    expect(pickSecondAttemptProvider("claude", ["claude"], [])).toBe("claude");
    expect(pickSecondAttemptProvider("claude", [], [])).toBeNull();
  });

  it("puts both attempts in one group and keeps the plan labels", () => {
    const first = {
      id: "a1",
      labels: { "ganger-plan": "p1", "ganger-part": "3", other: "x" },
    };
    expect(attemptLabels({ first, letter: "B" })).toEqual({
      "ganger-plan": "p1",
      "ganger-part": "3",
      [JOB_LABELS.attemptGroup]: "a1",
      [JOB_LABELS.attempt]: "B",
    });
  });

  it("repeats what the user first asked", () => {
    expect(
      firstPrompt([
        { type: "assistant_message", text: "Hello" },
        { type: "user_message", text: "Fix the flaky login test" },
        { type: "user_message", text: "Also the footer" },
      ]),
    ).toBe("Fix the flaky login test");
  });
});
