import pino from "pino";
import { describe, expect, it, vi } from "vitest";
import { PARENT_AGENT_ID_LABEL } from "@ganger/protocol/agent-labels";
import type { ManagedAgent } from "../agent/agent-manager.js";
import { JobReviews, REVIEWED_BY_LABEL } from "./job-reviews.js";

function fakeAgent(id: string, labels: Record<string, string>, provider = "claude"): ManagedAgent {
  return {
    id,
    provider,
    cwd: "/work/booking-app",
    workspaceId: "w1",
    labels,
    config: { provider, cwd: "/work/booking-app", title: "Reminder settings page" },
  } as unknown as ManagedAgent;
}

function setup() {
  const agents = new Map<string, ManagedAgent>();
  const job = fakeAgent("job", { [REVIEWED_BY_LABEL]: "codex" });
  agents.set(job.id, job);
  const manager = {
    getAgent: (id: string) => agents.get(id) ?? null,
    createAgent: vi.fn(
      async (
        config: { provider: string },
        _id: unknown,
        options: { labels: Record<string, string> },
      ) => {
        const reviewer = fakeAgent("reviewer", options.labels, config.provider);
        agents.set(reviewer.id, reviewer);
        return reviewer;
      },
    ),
    setLabels: vi.fn(async (id: string, labels: Record<string, string>) => {
      const agent = agents.get(id);
      if (agent) agent.labels = { ...agent.labels, ...labels };
    }),
    getLastAssistantMessage: vi.fn(async () => "The 2 hours option is never saved."),
  };
  const runPrompt = vi.fn(async () => undefined);
  const reviews = new JobReviews(manager as never, runPrompt, pino({ level: "silent" }));
  return { agents, job, manager, runPrompt, reviews };
}

describe("JobReviews", () => {
  it("starts one labelled reviewer once the job is ready for review", async () => {
    const { job, manager, runPrompt, reviews } = setup();
    reviews.onReadyForReview(job);
    await vi.waitFor(() => expect(runPrompt).toHaveBeenCalledTimes(1));
    const [config, , options] = manager.createAgent.mock.calls[0]!;
    expect(config).toMatchObject({ provider: "codex", cwd: "/work/booking-app" });
    expect(options.labels).toMatchObject({
      "ganger-reviewer": "1",
      [PARENT_AGENT_ID_LABEL]: "job",
      "ganger-can-edit": "never",
      "ganger-can-push": "never",
    });
    expect(runPrompt.mock.calls[0]?.[0]).toBe("reviewer");
    reviews.onReadyForReview(job);
    await Promise.resolve();
    expect(manager.createAgent).toHaveBeenCalledTimes(1);
  });

  it("does not start a reviewer just because the job's turn ended", async () => {
    const { job, manager, reviews } = setup();
    reviews.onTurnCompleted(job);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(manager.createAgent).not.toHaveBeenCalled();
  });

  it("sends the reviewer's findings back to the job once", async () => {
    const { agents, job, runPrompt, reviews } = setup();
    reviews.onReadyForReview(job);
    await vi.waitFor(() => expect(runPrompt).toHaveBeenCalledTimes(1));
    const reviewer = agents.get("reviewer")!;
    reviews.onTurnCompleted(reviewer);
    await vi.waitFor(() => expect(runPrompt).toHaveBeenCalledTimes(2));
    expect(runPrompt.mock.calls[1]?.[0]).toBe("job");
    expect(runPrompt.mock.calls[1]?.[1]).toContain("The 2 hours option is never saved.");
    reviews.onTurnCompleted(reviewer);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(runPrompt).toHaveBeenCalledTimes(2);
  });

  it("leaves jobs without a reviewer alone", async () => {
    const { manager, reviews } = setup();
    reviews.onReadyForReview(fakeAgent("plain", {}));
    await Promise.resolve();
    expect(manager.createAgent).not.toHaveBeenCalled();
  });
});
