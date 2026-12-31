import { expect, it } from "vitest";
import type { ShareState } from "@ganger/protocol/share";
import { newJobPc } from "./new-job-pcs";

const sharing = (newJobsOn: string, online = true): ShareState => ({
  self: { serverId: "lap", name: "laptop", type: "laptop" },
  peers: [{ serverId: "desk", name: "studio-pc", type: "desktop", online }],
  jobs: [],
  copies: [],
  moves: [],
  settings: {
    keepCopies: true,
    stayAwake: true,
    newJobsOn,
    sameProjects: true,
    sameNetwork: true,
    sameMcpServers: true,
    sendSecrets: true,
  },
});

it("puts new jobs on the PC the user picked while it is on", () => {
  expect(newJobPc(sharing("here"), new Map())).toBe("lap");
  expect(newJobPc(sharing("desk"), new Map())).toBe("desk");
  expect(newJobPc(sharing("desk", false), new Map())).toBe("lap");
  expect(newJobPc(sharing("unlinked"), new Map())).toBe("lap");
});

it("picks the quieter PC, and this one when they are equal", () => {
  expect(
    newJobPc(
      sharing("quieter"),
      new Map([
        ["lap", 2],
        ["desk", 1],
      ]),
    ),
  ).toBe("desk");
  expect(
    newJobPc(
      sharing("quieter"),
      new Map([
        ["lap", 1],
        ["desk", 1],
      ]),
    ),
  ).toBe("lap");
  expect(newJobPc(sharing("quieter", false), new Map([["lap", 2]]))).toBe("lap");
});
