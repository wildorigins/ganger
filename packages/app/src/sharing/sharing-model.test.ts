import { describe, expect, it } from "vitest";
import { MOVED_TO_LABEL, OTHER_VERSION_LABEL } from "@ganger/protocol/agent-labels";
import { DEFAULT_SHARING_SETTINGS, type ShareState } from "@ganger/protocol/share";
import type { AggregatedAgent } from "@/hooks/use-aggregated-agents";
import { buildBoardModel } from "@/board/board-model";
import { jobsWithTwoVersions } from "./sharing-model";

const now = new Date("2026-12-31T13:20:00Z");

function agent(
  id: string,
  serverId: string,
  over: Partial<Omit<AggregatedAgent, "turn">> = {},
): AggregatedAgent {
  return {
    id,
    serverId,
    serverLabel: serverId,
    title: id,
    status: "running",
    createdAt: now,
    lastActivityAt: now,
    turn: { phase: "open", startedAt: now },
    provider: "claude",
    labels: {},
    projectPlacement: { projectKey: "app", projectName: "booking-app" },
    ...over,
  } as unknown as AggregatedAgent;
}

function sharing(over: Partial<ShareState> & { online?: boolean } = {}): ShareState {
  const { online = true, ...rest } = over;
  return {
    self: { serverId: "lap", name: "laptop", type: "laptop" },
    peers: [{ serverId: "desk", name: "studio-pc", type: "desktop", online }],
    jobs: [],
    copies: [],
    moves: [],
    settings: DEFAULT_SHARING_SETTINGS,
    ...rest,
  };
}

function working(agents: AggregatedAgent[], state: ShareState | null, pcId?: string) {
  return buildBoardModel({ agents, plannedJobs: [], sharing: state, pcId, now }).columns.working;
}

const copy = {
  agentId: "a",
  at: "2026-12-31T13:08:00Z",
  fromServerId: "desk",
  fromName: "studio-pc",
  title: "Payments",
  provider: "claude",
  projectName: "booking-app",
  working: true,
};

describe("the board with two PCs", () => {
  it("is as it was without another PC", () => {
    const [job] = working([agent("a", "lap")], sharing({ peers: [] }));
    expect(job.place).toBeUndefined();
    expect(job.key).toBe("lap:a");
  });

  it("puts this PC's jobs first and offers to bring the others here", () => {
    const jobs = working([agent("a", "desk"), agent("b", "lap")], sharing());
    expect(jobs.map((job) => [job.agentId, job.place?.pc.name, job.place?.action])).toEqual([
      ["b", "laptop", null],
      ["a", "studio-pc", "bring"],
    ]);
  });

  it("shows only one PC's jobs when asked", () => {
    const agents = [agent("a", "desk"), agent("b", "lap")];
    expect(working(agents, sharing(), "desk").map((job) => job.agentId)).toEqual(["a"]);
  });

  it("lists a job once while both PCs have it", () => {
    const both = [agent("a", "desk"), agent("a", "lap")];
    expect(working(both, sharing()).map((job) => job.serverId)).toEqual(["lap"]);
    const held = sharing({
      jobs: [{ agentId: "a", state: "held", peerName: "studio-pc", rival: true, copiedAt: null }],
    });
    expect(working(both, held).map((job) => job.serverId)).toEqual(["desk"]);
    expect(working(both.toReversed(), held).map((job) => job.serverId)).toEqual(["desk"]);
  });

  it("leaves out what moved away and versions that were not kept", () => {
    const agents = [
      agent("a", "lap", { labels: { [MOVED_TO_LABEL]: "studio-pc" } }),
      agent("b", "lap", { labels: { [OTHER_VERSION_LABEL]: "studio-pc" } }),
    ];
    expect(working(agents, null)).toEqual([]);
  });

  it("shows the jobs of a PC that is off, from their copies", () => {
    const [job] = working([], sharing({ online: false, copies: [copy] }));
    expect(job).toMatchObject({
      key: "a",
      title: "Payments",
      tone: "idle",
      status: { key: "sharing.card.stoppedWith", values: { name: "studio-pc" } },
      place: { action: "carry-on", copyAt: copy.at },
    });
  });

  it("offers nothing for a job of a PC that is off without a copy", () => {
    const [job] = working([agent("a", "desk")], sharing({ online: false }));
    expect(job.place?.action).toBeNull();
  });

  it("follows a move", () => {
    const move = { agentId: "a", peerName: "studio-pc", fromCopy: false } as const;
    const [coming] = working(
      [agent("a", "desk")],
      sharing({ moves: [{ ...move, direction: "from", phase: "copying" }] }),
    );
    expect(coming.place?.move).toEqual({
      text: { key: "sharing.move.copying", values: { name: "laptop" } },
      percent: 52,
    });
    const [going] = working(
      [agent("a", "lap")],
      sharing({ moves: [{ ...move, direction: "to", phase: "finishing" }] }),
    );
    expect(going.place?.move?.text.key).toBe("sharing.move.finishing");
  });
});

it("offers two versions to compare only while the other PC is on", () => {
  const jobs: ShareState["jobs"] = [
    { agentId: "a", state: "here", peerName: "studio-pc", rival: true, copiedAt: null },
    { agentId: "b", state: "here", peerName: null, rival: false, copiedAt: null },
  ];
  expect(jobsWithTwoVersions(sharing({ jobs }))).toEqual([{ agentId: "a", peerName: "studio-pc" }]);
  expect(jobsWithTwoVersions(sharing({ jobs, online: false }))).toEqual([]);
});
