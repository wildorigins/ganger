import { describe, expect, it } from "vitest";
import type { ClaudeMcpServer } from "@ganger/protocol/claude-mcp";
import { claudeMcpStatus, folderName, isSettling, sortByOrigin } from "./claude-mcp-view";

function server(change: Partial<ClaudeMcpServer>): ClaudeMcpServer {
  return {
    name: "linear",
    label: "linear",
    origin: "own",
    plugin: null,
    host: "mcp.linear.app",
    command: null,
    status: "connected",
    tools: 1,
    error: null,
    blockedHosts: [],
    enabled: true,
    signingIn: false,
    ...change,
  };
}

describe("a Claude Code server's row", () => {
  it("offers Allow only while its address is held back", () => {
    expect(claudeMcpStatus(server({ status: "needs_address" })).action).toBe("allow");
    expect(claudeMcpStatus(server({ status: "address_off" })).action).toBe("allow");
    expect(claudeMcpStatus(server({})).action).toBeNull();
  });

  it("sends a connector's sign-in to claude.ai and keeps other sign-ins here", () => {
    const status = "needs_sign_in";
    expect(claudeMcpStatus(server({ status, origin: "claude_ai" })).action).toBe("open");
    expect(claudeMcpStatus(server({ status })).action).toBe("sign_in");
    expect(claudeMcpStatus(server({ status, signingIn: true })).action).toBeNull();
  });

  it("shows a status from a newer host as connecting rather than as an error", () => {
    expect(claudeMcpStatus(server({ status: "something_new" })).label).toBe("connecting");
  });
});

it("asks again only while something is still changing", () => {
  const state = (servers: ClaudeMcpServer[]) => ({ project: "/a", servers, connectorsOff: null });
  expect(isSettling(undefined)).toBe(false);
  expect(isSettling(state([server({})]))).toBe(false);
  expect(isSettling(state([server({}), server({ status: "connecting" })]))).toBe(true);
  expect(isSettling(state([server({ status: "needs_sign_in", signingIn: true })]))).toBe(true);
});

it("names a project by its folder", () => {
  expect(folderName("/home/me/booking-app/")).toBe("booking-app");
  expect(folderName("C:\\work\\shop")).toBe("shop");
});

it("lists claude.ai connectors, then the user's own servers, then the project's", () => {
  const names = sortByOrigin([
    server({ name: "sentry", origin: "project" }),
    server({ name: "linear" }),
    server({ name: "gmail", origin: "claude_ai" }),
    server({ name: "playwright" }),
  ]).map((entry) => entry.name);
  expect(names).toEqual(["gmail", "linear", "playwright", "sentry"]);
});
