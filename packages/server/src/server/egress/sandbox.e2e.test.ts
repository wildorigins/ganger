import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { startEgressProxy, type EgressProxy } from "./proxy.js";
import {
  buildAgentLaunch,
  detectSandbox,
  copySystemSshConfig,
  writeSandboxEntry,
  writeSshHelper,
  type AgentNetworkRuntime,
} from "./sandbox.js";

const status = await detectSandbox();

async function serve(servers: Server[], host: string, body: string): Promise<number> {
  const server = createServer((_req, res) => res.end(body));
  await new Promise<void>((resolve) => server.listen(0, host, () => resolve()));
  servers.push(server);
  const address = server.address();
  return typeof address === "object" && address ? address.port : 0;
}

/**
 * Stands in for an SSH server: sends a banner and records the first line the
 * client sends, which for ssh is its own version banner.
 */
async function sshStandIn(
  host: string,
  received: string[],
): Promise<{ server: net.Server; port: number }> {
  const server = net.createServer((socket) => {
    socket.write("SSH-2.0-GangerTest\r\n");
    socket.once("data", (chunk) => {
      received.push(String(chunk).split("\r\n")[0] ?? "");
      socket.destroy();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, host, () => resolve()));
  const address = server.address();
  return { server, port: typeof address === "object" && address ? address.port : 0 };
}

const hasSsh = await new Promise<boolean>((resolve) => {
  const child = spawn("ssh", ["-V"]);
  child.on("error", () => resolve(false));
  child.on("close", (code) => resolve(code === 0));
});

function closeServer(server: Server | net.Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

function run(command: string, args: string[], env: NodeJS.ProcessEnv): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(command, args, { env });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(stdout);
      else reject(new Error(`exit ${code}: ${stderr}`));
    });
  });
}

/**
 * Runs a real process in the sandbox. It may reach a server on an allowed
 * address through the proxy, is refused for one that is not allowed, and has
 * no network of its own to go around the proxy with.
 */
describe.skipIf(!status.enforced)("an agent in the sandbox", () => {
  let dir = "";
  let proxy: EgressProxy;
  const servers: Server[] = [];
  const decisions: Array<{ host: string; allowed: boolean; agentId: string | null }> = [];
  let allowedPort = 0;
  let refusedPort = 0;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "ganger-sandbox-"));
    allowedPort = await serve(servers, "127.0.0.1", "allowed server");
    refusedPort = await serve(servers, "127.0.0.2", "refused server");
    proxy = await startEgressProxy({
      isAllowed: (host) => host === "127.0.0.1",
      onRequest: (decision, allowed) =>
        decisions.push({ host: decision.host, allowed, agentId: decision.agentId }),
      socketPath: path.join(dir, "egress.sock"),
    });
  });

  afterAll(async () => {
    await proxy?.close();
    await Promise.all(servers.map(closeServer));
    await rm(dir, { recursive: true, force: true });
  });

  async function runtime(): Promise<AgentNetworkRuntime> {
    if (!status.enforced) throw new Error("no sandbox");
    return {
      bwrapPath: status.bwrapPath,
      nodePath: process.execPath,
      entryPath: await writeSandboxEntry(dir),
      sshHelperPath: await writeSshHelper(dir),
      sshConfigDir: await copySystemSshConfig(dir),
      proxyPort: proxy.port,
      proxySocket: proxy.socketPath,
      daemonPort: null,
      daemonSocket: null,
      localPorts: [],
    };
  }

  test("reaches the allowed server, is refused the other, and cannot go around", async () => {
    if (!status.enforced) return;
    const probe = path.join(dir, "probe.mjs");
    await writeFile(
      probe,
      `import http from "node:http";
import net from "node:net";
const proxy = new URL(process.env.HTTPS_PROXY);
function viaProxy(url) {
  return new Promise((resolve) => {
    const req = http.request(
      {
        host: proxy.hostname,
        port: proxy.port,
        path: url,
        headers: { "proxy-authorization": "Basic " + Buffer.from(decodeURIComponent(proxy.username) + ":x").toString("base64") },
      },
      (res) => {
        let body = "";
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () => resolve(res.statusCode + " " + body.trim()));
      },
    );
    req.on("error", (error) => resolve("error " + error.code));
    req.end();
  });
}
function direct(host, port) {
  return new Promise((resolve) => {
    const socket = net.connect(port, host, () => {
      socket.destroy();
      resolve("connected");
    });
    socket.on("error", (error) => resolve(error.code));
  });
}
const result = {
  allowed: await viaProxy("http://127.0.0.1:${allowedPort}/"),
  refused: await viaProxy("http://127.0.0.2:${refusedPort}/"),
  directRefused: await direct("127.0.0.2", ${refusedPort}),
  directAllowed: await direct("127.0.0.1", ${allowedPort}),
  directOutside: await direct("1.1.1.1", 443),
  seesHostProcess: (await import("node:fs")).existsSync("/proc/${process.pid}"),
};
process.stdout.write(JSON.stringify(result));
`,
    );
    const launch = buildAgentLaunch(await runtime(), {
      command: process.execPath,
      args: [probe],
      env: { PATH: process.env.PATH, GANGER_AGENT_ID: "agent-42" },
    });
    const output = await run(launch.command, launch.args, launch.env);
    const result = JSON.parse(output) as Record<string, string>;

    expect(result.allowed).toBe("200 allowed server");
    expect(result.refused).toMatch(/^403 Ganger blocked 127\.0\.0\.2/);
    // The sandbox's own loopback has nothing on these ports, and there is no other network.
    expect(result.directRefused).toBe("ECONNREFUSED");
    expect(result.directAllowed).toBe("ECONNREFUSED");
    expect(result.directOutside).toMatch(/ENETUNREACH|EHOSTUNREACH|ECONNREFUSED/);
    // Only the network is separate: processes started elsewhere stay visible.
    expect(result.seesHostProcess).toBe(true);
    expect(decisions).toEqual([
      { host: "127.0.0.1", allowed: true, agentId: "agent-42" },
      { host: "127.0.0.2", allowed: false, agentId: "agent-42" },
    ]);
  });

  test.skipIf(!hasSsh)("git over SSH goes through the proxy to allowed hosts only", async () => {
    const received: string[] = [];
    const allowed = await sshStandIn("127.0.0.1", received);
    const refused = await sshStandIn("127.0.0.2", received);
    servers.push(allowed.server as unknown as Server, refused.server as unknown as Server);
    decisions.length = 0;
    const sshTo = (host: string, port: number) =>
      `eval "$GIT_SSH_COMMAND" -o BatchMode=yes -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o ConnectTimeout=5 -p ${port} git@${host} true 2>&1; echo "exit=$?"`;
    const launch = buildAgentLaunch(await runtime(), {
      command: "/bin/sh",
      args: ["-c", `${sshTo("127.0.0.1", allowed.port)}; ${sshTo("127.0.0.2", refused.port)}`],
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        SSH_AUTH_SOCK: process.env.SSH_AUTH_SOCK,
        GANGER_AGENT_ID: "agent-ssh",
      },
    });
    const output = await run(launch.command, launch.args, launch.env);

    expect(received, output).toEqual([expect.stringMatching(/^SSH-2\.0-/)]);
    expect(output).toContain("Ganger blocked 127.0.0.2");
    expect(decisions).toEqual([
      { host: "127.0.0.1", allowed: true, agentId: "agent-ssh" },
      { host: "127.0.0.2", allowed: false, agentId: "agent-ssh" },
    ]);
  });
});
