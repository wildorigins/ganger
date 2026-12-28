import { describe, expect, test, vi } from "vitest";
import { buildHostDraftRoute, buildHostJobRoute } from "@/utils/host-routes";
import { parseReviewRoute, parseTabRoute } from "./routes";

vi.mock("expo-router", () => ({ router: {} }));

describe("tab routes", () => {
  test("reads back the addresses it builds", () => {
    expect(parseTabRoute(buildHostJobRoute("s/1", "a b"))).toEqual({
      serverId: "s/1",
      kind: "job",
      id: "a b",
    });
    expect(parseTabRoute(buildHostDraftRoute("s", "d"))).toMatchObject({ kind: "draft", id: "d" });
  });

  test("other pages are not tabs, but a review keeps its job's tab", () => {
    expect(parseTabRoute("/board")).toBeNull();
    expect(parseTabRoute("/h/s/review/a")).toBeNull();
    expect(parseReviewRoute("/h/s/review/a")).toEqual({ serverId: "s", agentId: "a" });
  });
});
