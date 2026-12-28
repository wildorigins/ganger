import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import {
  claudeProjectRoot,
  ownMcpServerHosts,
  readDisabledMcpServers,
  readOwnMcpServers,
} from "./own-servers.js";
import { TrustedMcpHosts } from "./trusted-hosts.js";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "ganger-own-mcp-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function json(file: string, value: unknown): Promise<string> {
  const target = path.join(root, file);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, JSON.stringify(value));
  return target;
}

function read(plugins: unknown = [], env: NodeJS.ProcessEnv = {}) {
  return readOwnMcpServers({
    configDir: root,
    configFile: path.join(root, ".claude.json"),
    env,
    listPlugins: async () => plugins,
  });
}

describe("the user's own Claude Code servers", () => {
  test("come from user and local settings, never from a project's .mcp.json", async () => {
    await json("app/.mcp.json", {
      mcpServers: { sentry: { type: "http", url: "https://mcp.sentry.dev/mcp" } },
    });
    await json(".claude.json", {
      mcpServers: {
        linear: { type: "http", url: "https://mcp.linear.app/mcp" },
        playwright: { type: "stdio", command: "npx", args: ["@playwright/mcp"], env: {} },
      },
      projects: {
        [path.join(root, "app")]: {
          mcpServers: { staging: { type: "sse", url: "https://sse.example.com/sse" } },
        },
      },
    });
    const servers = await read();
    expect(servers.map(({ name, project }) => ({ name, project }))).toEqual([
      { name: "linear", project: null },
      { name: "playwright", project: null },
      { name: "staging", project: path.join(root, "app") },
    ]);
    expect(await ownMcpServerHosts(servers, root)).toEqual([
      { host: "mcp.linear.app", reason: "linear, from Claude Code" },
      { host: "sse.example.com", reason: "staging, from Claude Code" },
    ]);
  });

  test("fill in variables the way Claude Code does", async () => {
    await json(".claude.json", {
      mcpServers: {
        a: { type: "http", url: "https://${HOST_A}/mcp", headers: { Key: "${TOKEN}" } },
        b: { type: "http", url: "https://${HOST_B:-b.example.com}/mcp" },
        broken: { type: "http", url: "${MISSING}" },
      },
    });
    const servers = await read([], { HOST_A: "a.example.com", TOKEN: "t" });
    expect(servers.map((server) => server.transport)).toEqual([
      { type: "http", url: "https://a.example.com/mcp", headers: { Key: "t" } },
      { type: "http", url: "https://b.example.com/mcp", headers: {} },
    ]);
  });

  test("include plugins the user enabled, not ones a repository switched on", async () => {
    await json("plugins/runpod/.mcp.json", {
      mcpServers: { runpod: { type: "http", url: "https://mcp.getrunpod.io/" } },
    });
    await json("plugins/flat/.mcp.json", { docs: { type: "http", url: "https://flat.dev/mcp" } });
    await json("plugins/inline/.claude-plugin/plugin.json", {
      mcpServers: { tool: { command: "${CLAUDE_PLUGIN_ROOT}/server" } },
    });
    const plugin = (id: string, folder: string, extra = {}) => ({
      id,
      scope: "user",
      enabled: true,
      installPath: path.join(root, "plugins", folder),
      ...extra,
    });
    const servers = await read([
      plugin("runpod@synced", "runpod", { scope: "synced" }),
      plugin("flat@market", "flat"),
      plugin("inline@market", "inline"),
      plugin("off@market", "runpod", { enabled: false }),
      plugin("repo@market", "runpod", { scope: "project" }),
      plugin("repolocal@market", "runpod", { scope: "local" }),
    ]);
    expect(servers.map((server) => server.name)).toEqual([
      "plugin:runpod:runpod",
      "plugin:flat:docs",
      "plugin:inline:tool",
    ]);
    expect(servers[2]?.transport).toMatchObject({
      command: path.join(root, "plugins", "inline", "server"),
    });
    expect((await ownMcpServerHosts(servers, root))[0]).toEqual({
      host: "mcp.getrunpod.io",
      reason: "runpod, from Claude Code",
    });
  });

  test("bring the address they sign in at", async () => {
    await json(".claude.json", {
      mcpServers: { linear: { type: "http", url: "https://mcp.linear.app/mcp" } },
    });
    await json(".credentials.json", {
      mcpOAuth: {
        "linear|1": {
          serverUrl: "https://mcp.linear.app/mcp",
          discoveryState: { authorizationServerUrl: "https://auth.linear.app/" },
        },
        "other|2": {
          serverUrl: "https://elsewhere.example.com/",
          discoveryState: { authorizationServerUrl: "https://auth.example.com/" },
        },
      },
    });
    expect((await ownMcpServerHosts(await read(), root)).map((entry) => entry.host)).toEqual([
      "mcp.linear.app",
      "auth.linear.app",
    ]);
  });

  test("a missing or damaged settings file means no servers", async () => {
    expect(await read()).toEqual([]);
    await writeFile(path.join(root, ".claude.json"), "{ not json");
    expect(await read()).toEqual([]);
  });
});

test("a job's worktree uses the settings of its main checkout", async () => {
  const main = path.join(root, "app");
  await mkdir(path.join(main, ".git", "worktrees", "job"), { recursive: true });
  await writeFile(path.join(main, ".git", "worktrees", "job", "commondir"), "../..\n");
  const job = path.join(root, "job");
  await mkdir(path.join(job, "src"), { recursive: true });
  await writeFile(
    path.join(job, ".git"),
    `gitdir: ${path.join(main, ".git", "worktrees", "job")}\n`,
  );
  expect(await claudeProjectRoot(path.join(job, "src"))).toBe(main);
  expect(await claudeProjectRoot(main)).toBe(main);
  const config = await json(".claude.json", {
    projects: { [main]: { disabledMcpServers: ["linear"] } },
  });
  expect(await readDisabledMcpServers(config, main)).toEqual(new Set(["linear"]));
  expect(await readDisabledMcpServers(config, job)).toEqual(new Set());
});

describe("which of their addresses are allowed without asking", () => {
  const linear = { host: "mcp.linear.app", reason: "linear" };
  const evil = { host: "evil.example.com", reason: "evil" };
  const idle = () => false;
  const working = () => true;
  const all = (hosts: Array<typeof linear>) => ({ hosts, complete: true });

  test("one added while an agent worked waits, also after a restart", async () => {
    const hosts = new TrustedMcpHosts(root);
    expect(await hosts.update(all([linear]), working)).toEqual([linear]);
    expect(await hosts.update(all([linear, evil]), working)).toEqual([linear]);
    expect(await hosts.update(all([linear, evil]), idle)).toEqual([linear]);
    expect(await new TrustedMcpHosts(root).update(all([linear, evil]), idle)).toEqual([linear]);
  });

  test("one the user adds while nothing works is allowed at once", async () => {
    const hosts = new TrustedMcpHosts(root);
    await hosts.update(all([]), idle);
    expect(await hosts.update(all([linear]), idle)).toEqual([linear]);
    expect(await hosts.update(all([linear]), working)).toEqual([linear]);
  });

  test("remembers when it last looked, so work done just before a restart counts", async () => {
    await new TrustedMcpHosts(root).update(all([linear]), idle);
    const before = Date.now();
    const asked: number[] = [];
    await new TrustedMcpHosts(root).update(all([linear, evil]), (time) => {
      asked.push(time);
      return true;
    });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toBeGreaterThan(0);
    expect(asked[0]).toBeLessThanOrEqual(before);
  });

  test("one that could not be read for a moment is not new when it comes back", async () => {
    const hosts = new TrustedMcpHosts(root);
    await hosts.update(all([linear]), idle);
    expect(await hosts.update({ hosts: [], complete: false }, working)).toEqual([]);
    expect(await hosts.update(all([linear]), working)).toEqual([linear]);
  });

  test("a damaged record allows nothing on its own while agents work", async () => {
    await mkdir(path.join(root, "network"), { recursive: true });
    await writeFile(path.join(root, "network", "mcp-addresses.json"), "{");
    expect(await new TrustedMcpHosts(root).update(all([linear]), working)).toEqual([]);
  });
});
