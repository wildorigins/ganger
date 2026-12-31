import type { TFunction } from "i18next";
import { buildNetworkRequest } from "@ganger/protocol/network-request";
import { describe, expect, it } from "vitest";
import type { AggregatedAgent } from "@/hooks/use-aggregated-agents";
import { boardColumnForAgent, PLAN_LABELS, readPart } from "@ganger/protocol/board";
import {
  parsePlan,
  readyWaitingJobs,
  singleJobPlan,
  type WaitingJob,
} from "@ganger/protocol/planned-jobs";
import {
  buildBoardModel,
  keepSameJobs,
  describeAfter,
  describeQuestion,
  formatElapsed,
} from "@/board/board-model";
import { removePlanJob } from "@/board/planner";

const now = new Date("2026-11-13T10:20:00");

function agent(overrides: Partial<AggregatedAgent> = {}): AggregatedAgent {
  return {
    id: "a1",
    serverId: "s1",
    serverLabel: "This PC",
    title: "Email reminders the day before",
    status: "idle",
    turn: { phase: "idle", cancellationRequestId: null },
    lastActivityAt: new Date("2026-11-13T10:00:00"),
    createdAt: new Date("2026-11-13T09:00:00"),
    cwd: "/home/dan/booking-app",
    workspaceId: "w1",
    provider: "claude",
    labels: {},
    projectPlacement: null,
    ...overrides,
  } as AggregatedAgent;
}

function waiting(overrides: Partial<WaitingJob> = {}): WaitingJob {
  return {
    id: "j2",
    planId: "p1",
    planTitle: "Booking reminders",
    serverId: "s1",
    projectKey: "booking-app",
    projectName: "booking-app",
    title: "Text message reminders",
    part: 2,
    parts: 4,
    after: [1],
    createdAt: now.toISOString(),
    projectId: "proj",
    repoRoot: "/home/dan/booking-app",
    provider: "codex",
    prompt: "Send texts",
    ownWorkspace: true,
    ignoreSlots: false,
    ...overrides,
  };
}

describe("describeQuestion", () => {
  const t = ((key: string, values?: Record<string, unknown>) =>
    `${key} ${JSON.stringify(values)}`) as unknown as TFunction;

  it("names the address an agent wants, in the user's language", () => {
    const request = buildNetworkRequest({ id: "n", provider: "claude", host: "pypi.org" });
    expect(describeQuestion(request, t)).toBe('network.request.question {"host":"pypi.org"}');
  });

  it("reads the agent's own question", () => {
    expect(
      describeQuestion(
        {
          kind: "question",
          title: "Questions",
          input: { questions: [{ question: "Rewrite them, or keep Node 20?" }] },
        },
        t,
      ),
    ).toBe("Rewrite them, or keep Node 20?");
  });

  it("falls back to the description, then the title", () => {
    expect(describeQuestion({ kind: "tool", title: "Bash", description: "npm i" }, t)).toBe(
      "npm i",
    );
    expect(describeQuestion({ kind: "tool", title: "Bash" }, t)).toBe("Bash");
  });
});

describe("agents that belong to a job", () => {
  it("leave the reviewer the daemon starts off the board", () => {
    const model = buildBoardModel({
      agents: [agent({ id: "job" }), agent({ id: "reviewer", labels: { "ganger-reviewer": "1" } })],
      plannedJobs: [],
      now,
    });
    expect(model.jobCount).toBe(1);
  });

  it("keep a job in Working while its reviewer is still at work", () => {
    const passed = { "ganger-checks": "passed" };
    const reviewer = (status: AggregatedAgent["status"]) =>
      agent({
        id: "reviewer",
        status,
        labels: { "ganger-reviewer": "1", "ganger.parent-agent-id": "job" },
      });
    const reviewing = buildBoardModel({
      agents: [agent({ id: "job", labels: passed }), reviewer("running")],
      plannedJobs: [],
      now,
    });
    expect(reviewing.columns.working.map((job) => job.status.key)).toEqual([
      "board.status.reviewing",
    ]);
    expect(reviewing.columns.review).toEqual([]);
    const reviewed = buildBoardModel({
      agents: [agent({ id: "job", labels: passed }), reviewer("idle")],
      plannedJobs: [],
      now,
    });
    expect(reviewed.columns.review.map((job) => job.agentId)).toEqual(["job"]);
  });
});

describe("two attempts", () => {
  it("show as one card that opens their comparison", () => {
    const labels = (letter: string) => ({ "ganger-attempt-group": "g1", "ganger-attempt": letter });
    const model = buildBoardModel({
      agents: [
        agent({ id: "a", labels: labels("A") }),
        agent({ id: "b", labels: labels("B"), status: "running" }),
        agent({ id: "c", labels: labels("kept") }),
      ],
      plannedJobs: [],
      now,
    });
    expect(model.columns.working.map((job) => [job.agentId, job.attemptGroup])).toEqual([
      ["a", "g1"],
    ]);
    expect(model.columns.review.map((job) => job.agentId)).toEqual(["c"]);
  });

  it("names both agents on the card for two attempts, once when they are the same", () => {
    const providersFor = (first: string, second: string) =>
      buildBoardModel({
        agents: [
          agent({
            id: "a",
            provider: first,
            status: "running",
            labels: { "ganger-attempt-group": "g1", "ganger-attempt": "A" },
          }),
          agent({
            id: "b",
            provider: second,
            labels: { "ganger-attempt-group": "g1", "ganger-attempt": "B" },
          }),
        ],
        plannedJobs: [],
        now,
      }).columns.working.map((job) => job.providers);
    expect(providersFor("claude", "codex")).toEqual([["claude", "codex"]]);
    expect(providersFor("codex", "codex")).toEqual([["codex"]]);
  });
});

describe("board order", () => {
  it("keeps the parts of a plan together, ahead of jobs outside any plan", () => {
    const model = buildBoardModel({
      agents: [
        agent({ id: "loose", title: "Rewrite the install guide", status: "running" }),
        agent({
          id: "p3",
          title: "Reminder settings page",
          status: "running",
          labels: {
            [PLAN_LABELS.planTitle]: "Booking reminders",
            [PLAN_LABELS.part]: "3",
            [PLAN_LABELS.parts]: "4",
          },
        }),
        agent({
          id: "p1",
          title: "Email reminders the day before",
          status: "running",
          labels: {
            [PLAN_LABELS.planTitle]: "Booking reminders",
            [PLAN_LABELS.part]: "1",
            [PLAN_LABELS.parts]: "4",
          },
        }),
      ],
      plannedJobs: [],
      now,
    });
    expect(model.columns.working.map((job) => job.agentId)).toEqual(["p1", "p3", "loose"]);
  });

  it("keeps the jobs nothing happened to", () => {
    const build = (activity: Date) =>
      buildBoardModel({
        agents: [
          agent({ id: "busy", status: "running", lastActivityAt: activity }),
          agent({ id: "quiet", status: "running" }),
        ],
        plannedJobs: [],
        now,
      });
    const before = build(now);
    const after = keepSameJobs(before, build(new Date(now.getTime() + 1000)));
    const job = (model: typeof before, id: string) =>
      model.columns.working.find((entry) => entry.agentId === id);
    expect(job(after, "quiet")).toBe(job(before, "quiet"));
    expect(job(after, "busy")).not.toBe(job(before, "busy"));
  });

  it("leaves running jobs where they are, whichever of them did something last", () => {
    const [older, newer] = [new Date(now.getTime() - 60_000), new Date(now.getTime() - 30_000)];
    const running = [
      agent({ id: "older", status: "running", createdAt: older, lastActivityAt: now }),
      agent({ id: "newer", status: "running", createdAt: newer, lastActivityAt: newer }),
    ];
    for (const agents of [running, running.toReversed()]) {
      const model = buildBoardModel({ agents, plannedJobs: [], now });
      expect(model.columns.working.map((job) => job.agentId)).toEqual(["newer", "older"]);
    }
  });
});

describe("boardColumnForAgent", () => {
  it("puts a running turn in Working", () => {
    const state = boardColumnForAgent(
      agent({
        status: "running",
        turn: {
          phase: "open",
          turnId: "t",
          startedAt: new Date("2026-11-13T10:16:00"),
          cancellationRequestId: null,
        },
      }),
    );
    expect(state.column).toBe("working");
    expect(formatElapsed(state.since, now)).toEqual({
      key: "board.elapsed.minutes",
      values: { count: 4 },
    });
  });

  it("puts a pending permission in Needs you even while the turn is open", () => {
    const state = boardColumnForAgent(
      agent({
        status: "running",
        pendingPermissionCount: 1,
        turn: { phase: "open", turnId: "t", startedAt: null, cancellationRequestId: null },
      }),
    );
    expect(state.column).toBe("needs-you");
    expect(state.status.key).toBe("board.status.waitingForAnswer");
  });

  it("puts errors in Needs you and finished jobs in Review", () => {
    expect(boardColumnForAgent(agent({ status: "error" })).column).toBe("needs-you");
    expect(boardColumnForAgent(agent()).column).toBe("review");
    expect(boardColumnForAgent(agent({ status: "initializing" })).column).toBe("up-next");
  });
});

describe("buildBoardModel", () => {
  it("counts projects, running agents and jobs finished today", () => {
    const model = buildBoardModel({
      now,
      agents: [
        agent({
          id: "a",
          status: "running",
          turn: { phase: "open", turnId: "t", startedAt: null, cancellationRequestId: null },
          projectPlacement: {
            projectKey: "booking-app",
            projectName: "booking-app",
            checkout: { kind: "not-git" },
          } as unknown as AggregatedAgent["projectPlacement"],
        }),
        agent({
          id: "b",
          projectPlacement: {
            projectKey: "docs-site",
            projectName: "docs-site",
            checkout: { kind: "not-git" },
          } as unknown as AggregatedAgent["projectPlacement"],
        }),
        agent({ id: "c", archivedAt: now }),
      ],
      plannedJobs: [waiting()],
    });
    expect(model.columns.working).toHaveLength(1);
    expect(model.columns.review).toHaveLength(1);
    expect(model.columns["up-next"][0].status).toEqual({
      key: "board.status.waitsForOne",
      values: { part: 1 },
    });
    expect(model.jobCount).toBe(3);
    expect(model.finishedTodayCount).toBe(1);
    expect(model.projectCount).toBe(2);
    expect(model.runningCount).toBe(1);
    expect(model.jobCountByProject.get("booking-app")).toBe(2);
  });

  it("filters to one project and to a search", () => {
    const placement = {
      projectKey: "storefront",
      projectName: "storefront",
      checkout: { kind: "not-git" },
    } as unknown as AggregatedAgent["projectPlacement"];
    const agents = [agent({ id: "a", projectPlacement: placement }), agent({ id: "b" })];
    expect(
      buildBoardModel({ now, agents, plannedJobs: [], projectName: "storefront" }).jobCount,
    ).toBe(1);
    expect(buildBoardModel({ now, agents, plannedJobs: [], query: "EMAIL" }).jobCount).toBe(2);
    expect(buildBoardModel({ now, agents, plannedJobs: [], query: "basket" }).jobCount).toBe(0);
  });
});

describe("plan labels", () => {
  it("reads the part and describes what a job waits for", () => {
    expect(readPart({ [PLAN_LABELS.part]: "2", [PLAN_LABELS.parts]: "4" })).toEqual({
      index: 2,
      total: 4,
    });
    expect(readPart({ [PLAN_LABELS.part]: "5", [PLAN_LABELS.parts]: "4" })).toBeNull();
    expect(describeAfter([])).toBeNull();
    expect(describeAfter([1])).toEqual({ form: "One", values: { part: 1 } });
    expect(describeAfter([3, 1, 2])).toEqual({ form: "Range", values: { first: 1, last: 3 } });
    expect(describeAfter([1, 2, 4])).toEqual({ form: "List", values: { list: "1, 2", last: 4 } });
  });

  it("starts a waiting job once the parts it waits for have finished", () => {
    const partOne = agent({
      labels: { [PLAN_LABELS.plan]: "p1", [PLAN_LABELS.part]: "1", [PLAN_LABELS.parts]: "4" },
    });
    const running = agent({
      ...partOne,
      status: "running",
      turn: { phase: "open", turnId: "t", startedAt: null, cancellationRequestId: null },
    });
    expect(readyWaitingJobs([waiting()], [running])).toHaveLength(0);
    expect(readyWaitingJobs([waiting()], [partOne])).toHaveLength(1);
    expect(readyWaitingJobs([waiting({ after: [1, 3] })], [partOne])).toHaveLength(0);
  });

  it("holds jobs past the slot limit unless they may skip it", () => {
    const busy = ["x", "y", "z"].map((id) =>
      agent({
        id,
        status: "running",
        turn: { phase: "open", turnId: id, startedAt: null, cancellationRequestId: null },
      }),
    );
    expect(readyWaitingJobs([waiting({ after: [] })], busy)).toHaveLength(0);
    expect(readyWaitingJobs([waiting({ after: [], ignoreSlots: true })], busy)).toHaveLength(1);
    expect(
      readyWaitingJobs(
        [waiting({ id: "a", after: [] }), waiting({ id: "b", after: [] })],
        busy.slice(1),
      ),
    ).toHaveLength(1);
  });
});

describe("parsePlan", () => {
  it("reads a plan from a fenced reply and drops waits on later or missing parts", () => {
    const plan = parsePlan(
      'Here is the plan:\n```json\n{"title": "Booking reminders", "jobs": [{"title": "Email reminders", "description": "Queue an email.", "after": [2]}, {"title": "Text reminders", "after": [1, 9]}]}\n```',
      "claude",
    );
    expect(plan?.title).toBe("Booking reminders");
    expect(plan?.jobs.map((job) => job.after)).toEqual([[], [1]]);
    expect(plan?.jobs[1].description).toBe("");
  });

  it("returns null for replies without a plan", () => {
    expect(parsePlan("I could not plan this.", "claude")).toBeNull();
    expect(parsePlan('{"title": "x", "jobs": []}', "claude")).toBeNull();
    expect(singleJobPlan("Fix the basket total", "codex").jobs[0].title).toBe(
      "Fix the basket total",
    );
  });
});

describe("removePlanJob", () => {
  it("renumbers the parts later jobs wait for", () => {
    const plan = {
      title: "Plan",
      jobs: [
        { key: "a", title: "One", description: "", after: [], provider: "claude" },
        { key: "b", title: "Two", description: "", after: [1], provider: "claude" },
        { key: "c", title: "Three", description: "", after: [1, 2], provider: "claude" },
      ],
    };
    expect(removePlanJob(plan, 0).jobs.map((job) => job.after)).toEqual([[], [1]]);
    expect(removePlanJob(plan, 1).jobs.map((job) => job.after)).toEqual([[], [1]]);
  });
});
