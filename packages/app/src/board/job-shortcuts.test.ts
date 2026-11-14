import { describe, expect, it } from "vitest";
import { nextWaitingJob } from "@/board/job-shortcuts";

describe("nextWaitingJob", () => {
  const waiting = [{ agentId: "a" }, { agentId: null }, { agentId: "b" }, { agentId: "c" }];

  it("starts with the oldest question and walks through the rest, round again", () => {
    expect(nextWaitingJob(waiting, null)).toBe("a");
    expect(nextWaitingJob(waiting, "a")).toBe("b");
    expect(nextWaitingJob(waiting, "c")).toBe("a");
    expect(nextWaitingJob(waiting, "elsewhere")).toBe("a");
  });

  it("has nothing to open when no job is waiting", () => {
    expect(nextWaitingJob([], "a")).toBeNull();
  });
});
