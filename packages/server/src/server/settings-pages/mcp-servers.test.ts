import { describe, expect, it } from "vitest";
import type { UserMcpServer } from "@ganger/protocol/settings-pages";
import { agentRole, mcpServersForRole, onlineMcpServerAddresses } from "./mcp-servers.js";

const servers: UserMcpServer[] = [
  {
    name: "github",
    description: "",
    enabled: true,
    roles: ["planner", "worker"],
    transport: { type: "stdio", command: "github-mcp", args: ["--read-only"], env: {} },
  },
  {
    name: "playwright",
    description: "",
    enabled: true,
    roles: ["worker", "reviewer"],
    transport: { type: "stdio", command: "npx", args: [], env: { HEADLESS: "1" } },
  },
  {
    name: "docs-search",
    description: "",
    enabled: false,
    roles: ["planner", "worker"],
    transport: { type: "http", url: "https://docs.example.dev/mcp", headers: {} },
  },
];

describe("MCP servers for agents", () => {
  it("reads an agent's role from its labels", () => {
    expect(agentRole({ "ganger-planner": "1" })).toBe("planner");
    expect(agentRole({ "ganger-reviewer": "job-1" })).toBe("reviewer");
    expect(agentRole({})).toBe("worker");
    expect(agentRole(undefined)).toBe("worker");
  });

  it("gives each role only the servers that are on and meant for it", () => {
    expect(Object.keys(mcpServersForRole(servers, "planner"))).toEqual(["github"]);
    expect(Object.keys(mcpServersForRole(servers, "worker"))).toEqual(["github", "playwright"]);
    expect(mcpServersForRole(servers, "reviewer")).toEqual({
      playwright: { type: "stdio", command: "npx", env: { HEADLESS: "1" } },
    });
  });

  it("puts online servers on the network list only while they are on", () => {
    expect(onlineMcpServerAddresses(servers)).toEqual([]);
    const on = servers.map((server): UserMcpServer => Object.assign({}, server, { enabled: true }));
    expect(onlineMcpServerAddresses(on)).toEqual([
      { label: "docs-search, added with its MCP server", baseUrl: "https://docs.example.dev/mcp" },
    ]);
  });
});
