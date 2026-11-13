import { describe, expect, test } from "vitest";

import { createJobRolesStore, mergeJobRoles } from "./job-roles.js";

describe("job roles", () => {
  test("a change sets, clears or keeps each role", () => {
    const current = {
      planner: { provider: "claude", model: "opus" },
      worker: { provider: "claude" },
    };
    expect(
      mergeJobRoles(current, {
        planner: null,
        reviewer: { provider: " codex ", model: " " },
      }),
    ).toEqual({ worker: { provider: "claude" }, reviewer: { provider: "codex" } });
  });

  test("a role needs a provider", () => {
    expect(() => mergeJobRoles({}, { planner: { provider: " " } })).toThrow("planner");
  });

  test("the store saves to config and reads back", async () => {
    let saved: Record<string, unknown> = {};
    const store = createJobRolesStore({
      persistedDaemonSettings: () => saved,
      persistAppliedDaemonSettings: async (patch) => {
        saved = { ...saved, ...patch };
      },
    });
    expect(store.get()).toEqual({});
    await store.set({ worker: { provider: "claude", model: "sonnet" } });
    await store.set({ reviewer: { provider: "codex" } });
    expect(store.get()).toEqual({
      worker: { provider: "claude", model: "sonnet" },
      reviewer: { provider: "codex" },
    });
    expect(saved).toEqual({
      jobRoles: {
        worker: { provider: "claude", model: "sonnet" },
        reviewer: { provider: "codex" },
      },
    });
  });
});
