import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";

import { EgressActivity } from "./activity.js";

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

describe("EgressActivity", () => {
  test("counts each host per day and lists refusals newest first", () => {
    let now = new Date(2026, 10, 13, 10, 0);
    const activity = new EgressActivity(null, () => now);
    activity.record("api.anthropic.com", true, "agent-1");
    activity.record("api.anthropic.com", true, "agent-1");
    activity.record("events.example-analytics.io", false, "agent-2");
    now = new Date(2026, 10, 13, 10, 5);
    activity.record("update.example-cli.dev", false, null);

    const today = activity.today();
    expect(today.hosts["api.anthropic.com"]).toEqual({ allowed: 2, blocked: 0 });
    expect(today.hosts["events.example-analytics.io"]).toEqual({ allowed: 0, blocked: 1 });
    expect(today.blocked.map((entry) => [entry.host, entry.agentId])).toEqual([
      ["update.example-cli.dev", null],
      ["events.example-analytics.io", "agent-2"],
    ]);
  });

  test("starts each day empty", () => {
    let now = new Date(2026, 10, 13, 23, 59);
    const activity = new EgressActivity(null, () => now);
    activity.record("github.com", true, null);
    now = new Date(2026, 10, 14, 0, 1);
    expect(activity.today()).toEqual({ hosts: {}, blocked: [] });
  });

  test("forgets a host's refusals once it is allowed", () => {
    const activity = new EgressActivity(null);
    activity.record("a.example", false, null);
    activity.record("b.example", false, null);
    activity.clearBlocked("a.example");
    expect(activity.today().blocked.map((entry) => entry.host)).toEqual(["b.example"]);
    expect(activity.today().hosts["a.example"]?.blocked).toBe(0);
  });

  test("keeps the day across a restart", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "egress-activity-"));
    dirs.push(dir);
    const file = path.join(dir, "network", "activity.json");
    const first = new EgressActivity(file);
    first.record("github.com", true, null);
    first.record("x.example", false, "agent-1");
    await first.flush();

    const second = new EgressActivity(file);
    await second.load();
    expect(second.today().hosts["github.com"]).toEqual({ allowed: 1, blocked: 0 });
    expect(second.today().blocked[0]).toMatchObject({ host: "x.example", agentId: "agent-1" });
  });
});
