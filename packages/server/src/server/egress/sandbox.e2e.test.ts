import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { startEgressProxy, type EgressProxy } from "./proxy.js";
import { buildAgentLaunch, detectSandbox, writeSandboxEntry } from "./sandbox.js";

const status = await detectSandbox();

async function serve(servers: Server[], host: string, body: string): Promise<number> {
  const server = createServer((_req, res) => res.end(body));
  await new Promise<void>((resolve) => server.listen(0, host, () => resolve()));
  servers.push(server);
  const address = server.address();
  return typeof address === "object" && address ? address.port : 0;
}

function closeServer(server: Server): Promise<void> {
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
};
process.stdout.write(JSON.stringify(result));
`,
    );
    const launch = buildAgentLaunch(
      {
        bwrapPath: status.bwrapPath,
        nodePath: process.execPath,
        entryPath: await writeSandboxEntry(dir),
        proxyPort: proxy.port,
        proxySocket: proxy.socketPath,
        daemonPort: null,
        daemonSocket: null,
        localPorts: [],
      },
      {
        command: process.execPath,
        args: [probe],
        env: { PATH: process.env.PATH, GANGER_AGENT_ID: "agent-42" },
      },
    );
    const output = await run(launch.command, launch.args, launch.env);
    const result = JSON.parse(output) as Record<string, string>;

    expect(result.allowed).toBe("200 allowed server");
    expect(result.refused).toMatch(/^403 Ganger blocked 127\.0\.0\.2/);
    // The sandbox's own loopback has nothing on these ports, and there is no other network.
    expect(result.directRefused).toBe("ECONNREFUSED");
    expect(result.directAllowed).toBe("ECONNREFUSED");
    expect(result.directOutside).toMatch(/ENETUNREACH|EHOSTUNREACH|ECONNREFUSED/);
    expect(decisions).toEqual([
      { host: "127.0.0.1", allowed: true, agentId: "agent-42" },
      { host: "127.0.0.2", allowed: false, agentId: "agent-42" },
    ]);
  });
});
