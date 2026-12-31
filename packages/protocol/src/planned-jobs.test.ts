import { describe, expect, it } from "vitest";
import { MOVED_TO_LABEL } from "./agent-labels.js";
import { PLAN_LABELS, type BoardAgent } from "./board.js";
import { finishedPartsByPlan } from "./planned-jobs.js";

function part(id: string, options: Partial<BoardAgent> = {}): BoardAgent {
  const now = new Date();
  return {
    id,
    status: "idle",
    turn: { phase: "idle" },
    createdAt: now,
    lastActivityAt: now,
    ...options,
    labels: { [PLAN_LABELS.plan]: "p1", [PLAN_LABELS.part]: "1", ...options.labels },
  };
}

describe("finished parts of a plan", () => {
  it("counts a finished job, and one put away after it was merged", () => {
    expect(finishedPartsByPlan([part("a")]).get("p1")).toEqual(new Set([1]));
    expect(finishedPartsByPlan([part("a", { archivedAt: new Date() })]).get("p1")).toEqual(
      new Set([1]),
    );
  });

  it("waits for the agent a job was handed to, not the one put away", () => {
    const handedOver = part("a", { archivedAt: new Date() });
    expect(finishedPartsByPlan([handedOver, part("b", { status: "running" })]).size).toBe(0);
    expect(finishedPartsByPlan([handedOver, part("b")]).get("p1")).toEqual(new Set([1]));
  });

  it("does not count a job that moved to another PC", () => {
    const moved = part("a", { archivedAt: new Date(), labels: { [MOVED_TO_LABEL]: "laptop" } });
    expect(finishedPartsByPlan([moved]).size).toBe(0);
  });
});
