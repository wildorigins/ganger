import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type {
  ClaudeMcpControl,
  ClaudeMcpServerStatus,
} from "../agent/providers/claude/mcp-control.js";
import { ClaudeMcpService, type HostState } from "./service.js";

class FakeClaude implements ClaudeMcpControl {
  servers: ClaudeMcpServerStatus[] = [];
  off: string | null = null;
  redirectUri: string | null = null;
  finished: string[] = [];
  signedIn = new Set<string>();
  closed = 0;
  async status() {
    return this.servers;
  }
  async connectorsOff() {
    return this.off;
  }
  async setEnabled(name: string, enabled: boolean) {
    this.servers = this.servers.map((server) =>
      server.name === name ? { ...server, status: enabled ? "connected" : "disabled" } : server,
    );
  }
  // Claude Code keeps the old status until the server is connected again.
  async reconnect(name: string) {
    if (!this.signedIn.has(name)) return;
    this.servers = this.servers.map((server) =>
      server.name === name ? { ...server, status: "connected", tools: [] } : server,
    );
  }
  async startSignIn(_name: string, redirectUri: string) {
    this.redirectUri = redirectUri;
    return "https://auth.example.com/authorize";
  }
  async finishSignIn(name: string, callbackUrl: string) {
    if (callbackUrl.includes("error=")) throw new Error("access denied");
    this.finished.push(callbackUrl);
    this.signedIn.add(name);
  }
  onExit() {}
  async close() {
    this.closed += 1;
  }
}

const http = (host: string) => ({ type: "http" as const, url: `https://${host}/mcp` });
const tools = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ name: `t${index}` }));

let root: string;
let claude: FakeClaude;
let hosts: Record<string, HostState>;
let reloads: number;
let plugins: () => Promise<unknown>;
let settings: { useClaudeServers: boolean; shareOwnServers: boolean };
let service: ClaudeMcpService;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "ganger-claude-mcp-"));
  claude = new FakeClaude();
  hosts = {};
  reloads = 0;
  plugins = async () => [];
  settings = { useClaudeServers: true, shareOwnServers: false };
  service = new ClaudeMcpService({
    settings: () => settings,
    launcher: async () => ({
      binary: "claude",
      env: { CLAUDE_CONFIG_DIR: root },
      open: () => claude,
    }),
    hostState: (host) => hosts[host] ?? "unknown",
    reloadNetwork: async () => {
      reloads += 1;
    },
    sandbox: (server) => ({ command: "boxed", args: [server.command, ...server.args] }),
    logger: { warn: () => undefined },
    timing: { pollMs: 1, settleMs: 0, giveUpMs: 20 },
    readStartError: async () => "error: Read-only file system",
    listPlugins: () => plugins(),
  });
});

afterEach(async () => {
  await service.stop();
  await rm(root, { recursive: true, force: true });
});

test("every server says whose it is, how it is and how many tools it has", async () => {
  hosts["mcp.linear.app"] = "allowed";
  hosts["registry.npmjs.org"] = "allowed";
  claude.servers = [
    {
      name: "claude.ai Gmail",
      status: "connected",
      scope: "claudeai",
      tools: tools(9),
      config: { type: "claudeai-proxy", url: "https://gmail.example.com/mcp", id: "1" },
    },
    { name: "claude.ai Notion", status: "needs-auth", scope: "claudeai" },
    {
      name: "linear",
      status: "connected",
      scope: "user",
      tools: tools(21),
      config: http("mcp.linear.app"),
    },
    {
      name: "plugin:runpod:pods",
      status: "disabled",
      scope: "dynamic",
      config: http("mcp.getrunpod.io"),
    },
    {
      name: "playwright",
      status: "failed",
      error: "Connection closed",
      scope: "user",
      config: { type: "stdio", command: "/usr/bin/npx", args: ["@playwright/mcp"] },
    },
  ];
  const state = await service.getState(root);
  expect(
    state.servers.map(({ label, origin, plugin, status, tools: count, host, command, error }) => ({
      label,
      origin,
      plugin,
      status,
      count,
      where: host ?? command,
      error,
    })),
  ).toEqual([
    {
      label: "Gmail",
      origin: "claude_ai",
      plugin: null,
      status: "connected",
      count: 9,
      where: "gmail.example.com",
      error: null,
    },
    {
      label: "Notion",
      origin: "claude_ai",
      plugin: null,
      status: "needs_sign_in",
      count: null,
      where: null,
      error: null,
    },
    {
      label: "linear",
      origin: "own",
      plugin: null,
      status: "connected",
      count: 21,
      where: "mcp.linear.app",
      error: null,
    },
    {
      label: "pods",
      origin: "own",
      plugin: "runpod",
      status: "off",
      count: null,
      where: "mcp.getrunpod.io",
      error: null,
    },
    {
      label: "playwright",
      origin: "own",
      plugin: null,
      status: "failed",
      count: null,
      where: "npx @playwright/mcp",
      error: "error: Read-only file system",
    },
  ]);
});

test("a project's server waits for its address, whatever Claude Code last heard from it", async () => {
  claude.servers = [
    { name: "sentry", status: "needs-auth", scope: "project", config: http("mcp.sentry.dev") },
  ];
  expect((await service.getState(root)).servers[0]).toMatchObject({
    origin: "project",
    status: "needs_address",
    blockedHosts: ["mcp.sentry.dev"],
  });
  hosts["mcp.sentry.dev"] = "off";
  expect((await service.getState(root)).servers[0]).toMatchObject({ status: "address_off" });
  hosts["mcp.sentry.dev"] = "allowed";
  expect((await service.getState(root)).servers[0]).toMatchObject({
    status: "needs_sign_in",
    blockedHosts: [],
  });
});

test("a server that keeps starting does not hold up the others", async () => {
  hosts["mcp.linear.app"] = "allowed";
  claude.servers = [
    { name: "linear", status: "connected", scope: "user", config: http("mcp.linear.app") },
    { name: "slow", status: "pending", scope: "user", config: { command: "slow-server" } },
  ];
  expect((await service.getState(root)).servers.map((server) => server.status)).toEqual([
    "connected",
    "connecting",
  ]);
});

test("the user's own addresses are read even when the plugins are not", async () => {
  await writeFile(
    path.join(root, ".claude.json"),
    JSON.stringify({ mcpServers: { linear: http("mcp.linear.app") } }),
  );
  plugins = () => Promise.reject(new Error("no"));
  expect(await service.ownHosts()).toEqual({
    hosts: [{ host: "mcp.linear.app", reason: "linear, from Claude Code" }],
    complete: false,
  });
  settings.useClaudeServers = false;
  expect(await service.ownHosts()).toBe("unused");
});

test("a uvx server that did not start asks for the addresses Python packages come from", async () => {
  claude.servers = [
    {
      name: "time",
      status: "failed",
      scope: "user",
      config: { type: "stdio", command: "uvx", args: ["mcp-server-time"] },
    },
  ];
  expect((await service.getState(root)).servers[0]).toMatchObject({
    status: "needs_address",
    blockedHosts: ["pypi.org", "files.pythonhosted.org"],
  });
});

test("says what replaces the claude.ai sign-in instead of an empty list", async () => {
  claude.off = "ANTHROPIC_API_KEY";
  expect(await service.getState(root)).toMatchObject({
    servers: [],
    connectorsOff: "ANTHROPIC_API_KEY",
  });
});

test("the switch is Claude Code's own", async () => {
  hosts["mcp.linear.app"] = "allowed";
  claude.servers = [
    { name: "linear", status: "connected", scope: "user", config: http("mcp.linear.app") },
  ];
  expect((await service.setEnabled(root, "linear", false)).servers[0]).toMatchObject({
    enabled: false,
    status: "off",
  });
});

describe("signing in to a server", () => {
  beforeEach(() => {
    hosts["mcp.linear.app"] = "allowed";
    claude.servers = [
      { name: "linear", status: "needs-auth", scope: "user", config: http("mcp.linear.app") },
    ];
  });

  test("Ganger waits for the browser and hands Claude Code what came back", async () => {
    expect(await service.startSignIn(root, "linear")).toBe("https://auth.example.com/authorize");
    expect((await service.getState(root)).servers[0]?.signingIn).toBe(true);
    const response = await fetch(`${claude.redirectUri}?code=abc&state=xyz`);
    expect(response.status).toBe(200);
    expect(claude.finished).toEqual([`${claude.redirectUri}?code=abc&state=xyz`]);
    expect(reloads).toBe(1);
    expect((await service.getState(root)).servers[0]).toMatchObject({
      status: "connected",
      signingIn: false,
    });
  });

  test("a refused sign-in says so in the browser and can be tried again", async () => {
    await service.startSignIn(root, "linear");
    const response = await fetch(`${claude.redirectUri}?error=access_denied`);
    expect(response.status).toBe(400);
    expect(await response.text()).toContain("access denied");
    expect(await service.startSignIn(root, "linear")).toBe("https://auth.example.com/authorize");
  });

  test("a refresh keeps the process that is waiting for the browser", async () => {
    await service.startSignIn(root, "linear");
    await service.getState(root, true);
    expect(claude.closed).toBe(0);
  });
});

test("other agents get the user's own servers only when shared, minus the ones turned off", async () => {
  const project = path.join(root, "app");
  await mkdir(path.join(project, ".git"), { recursive: true });
  await writeFile(
    path.join(project, ".mcp.json"),
    JSON.stringify({ mcpServers: { repo: http("repo.example.com") } }),
  );
  await writeFile(
    path.join(root, ".claude.json"),
    JSON.stringify({
      mcpServers: {
        linear: http("mcp.linear.app"),
        off: http("off.example.com"),
        local: { command: "npx", args: ["thing"] },
      },
      projects: {
        [project]: { disabledMcpServers: ["off"], mcpServers: { here: http("here.example.com") } },
        "/elsewhere": { mcpServers: { there: http("there.example.com") } },
      },
    }),
  );
  expect(await service.sharedServers(project)).toEqual({});
  settings.shareOwnServers = true;
  expect(await service.sharedServers(project)).toEqual({
    linear: http("mcp.linear.app"),
    local: { type: "stdio", command: "boxed", args: ["npx", "thing"] },
    here: http("here.example.com"),
  });
});
