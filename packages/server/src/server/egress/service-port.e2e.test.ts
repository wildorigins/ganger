import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { DaemonClient } from "../test-utils/daemon-client.js";
import { createTestGangerDaemon, type TestGangerDaemon } from "../test-utils/ganger-daemon.js";
import { detectSandbox } from "./sandbox.js";

const sandbox = await detectSandbox();
const UP = { timeout: 15_000, interval: 100 };
const BIG = 3_000_000;

/** A dev server that also reports what it can reach itself. */
const APP = `import http from "node:http";
import net from "node:net";
const [host, other] = process.argv.slice(2);
const dial = (address, port) => new Promise((resolve) => {
  const socket = net.connect(port, address, () => { socket.destroy(); resolve("connected"); });
  socket.on("error", (error) => resolve(error.code));
});
const viaProxy = (url) => new Promise((resolve) => {
  const proxy = new URL(process.env.HTTP_PROXY);
  const credentials = decodeURIComponent(proxy.username) + ":" + proxy.password;
  http.get({
    host: proxy.hostname, port: proxy.port, path: url,
    headers: { "proxy-authorization": "Basic " + Buffer.from(credentials).toString("base64") },
  }, (res) => { res.resume(); resolve(res.statusCode); });
});
const app = http.createServer(async (req, res) => {
  if (req.url === "/big") return res.end("x".repeat(${BIG}));
  if (req.url === "/out") {
    return res.end(JSON.stringify({
      direct: await dial("1.1.1.1", 443),
      pc: await dial("127.0.0.1", Number(other)),
      offTheList: await viaProxy("http://off-the-list.test/"),
    }));
  }
  res.end("the page");
});
app.on("upgrade", (req, socket) => {
  socket.write("HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: echo\\r\\nConnection: Upgrade\\r\\n\\r\\n");
  socket.pipe(socket);
});
setTimeout(() => app.listen(Number(process.env.GANGER_PORT), host), 1500);
`;

function load(
  port: number,
  url = "/",
  headers: http.OutgoingHttpHeaders = {},
): Promise<{ status: number | undefined; body: string }> {
  return new Promise((resolve, reject) => {
    const request = http.get({ host: "127.0.0.1", port, path: url, headers, agent: false });
    request.on("error", reject);
    request.on("response", (response) => {
      let body = "";
      response.on("data", (chunk) => (body += chunk));
      response.on("end", () => resolve({ status: response.statusCode, body }));
      response.on("error", reject);
    });
  });
}

const page = (port: number) =>
  load(port).then(
    (answer) => answer.body,
    (error: NodeJS.ErrnoException) => error.code,
  );

describe.skipIf(!sandbox.enforced)("a project's service in the sandbox", () => {
  let dir = "";
  let daemon: TestGangerDaemon;
  let client: DaemonClient;
  let workspaceId = "";
  const pcServer = http.createServer((_, response) => response.end("something else on this PC"));

  beforeAll(async () => {
    dir = realpathSync(await mkdtemp(path.join(tmpdir(), "ganger-service-")));
    const repo = path.join(dir, "shop");
    await mkdir(repo);
    await new Promise<void>((resolve) => pcServer.listen(0, "127.0.0.1", resolve));
    const other = (pcServer.address() as net.AddressInfo).port;
    const service = (host: string) => ({
      type: "service",
      command: `"${process.execPath}" app.mjs ${host} ${other}`,
    });
    await writeFile(path.join(repo, "app.mjs"), APP);
    await writeFile(
      path.join(repo, "ganger.json"),
      JSON.stringify({ scripts: { app: service("127.0.0.1"), six: service("::1") } }),
    );
    for (const args of [
      ["init", "-q", "-b", "main"],
      ["add", "."],
      ["-c", "user.email=test@example.com", "-c", "user.name=Test", "commit", "-qm", "First"],
    ]) {
      execFileSync("git", args, { cwd: repo });
    }
    daemon = await createTestGangerDaemon();
    client = new DaemonClient({
      url: `ws://127.0.0.1:${daemon.port}/ws`,
      appVersion: "999.0.0",
      clientId: crypto.randomUUID(),
    });
    await client.connect();
    const made = await client.createWorkspace({ source: { kind: "directory", path: repo } });
    workspaceId = made.workspace!.id;
  }, 60_000);

  afterAll(async () => {
    await client?.close();
    await daemon?.close();
    pcServer.close();
    await rm(dir, { recursive: true, force: true });
  });

  async function find(scriptName: string) {
    const { scripts } = await client.listWorkspaceScripts(workspaceId);
    return scripts!.find((script) => script.scriptName === scriptName)!;
  }

  async function start(scriptName: string): Promise<number> {
    await client.startWorkspaceScript(workspaceId, scriptName);
    return (await find(scriptName)).port!;
  }

  test("loads from this PC while it runs, and still can't get out", async () => {
    const port = await start("app");
    expect(await page(port), "closed until the service is up").toBe("ECONNREFUSED");
    await expect.poll(() => page(port), UP).toBe("the page");

    const { hostname } = await find("app");
    const proxied = await load(daemon.port, "/", { Host: `${hostname}:${daemon.port}` });
    expect(proxied).toEqual({ status: 200, body: "the page" });
    const many = await Promise.all(Array.from({ length: 20 }, () => load(port, "/big")));
    expect(many.map((answer) => answer.body.length)).toEqual(Array(20).fill(BIG));

    const socket = net.connect({ host: "127.0.0.1", port });
    socket.write(
      "GET / HTTP/1.1\r\nHost: localhost\r\nUpgrade: echo\r\nConnection: Upgrade\r\n\r\n",
    );
    let received = "";
    socket.on("data", (chunk) => (received += chunk));
    await expect.poll(() => received, UP).toContain("101 Switching Protocols");
    socket.write("reload");
    await expect.poll(() => received, UP).toContain("reload");
    socket.destroy();

    const out = JSON.parse((await load(port, "/out")).body) as Record<string, unknown>;
    expect(out.direct).toMatch(/ENETUNREACH|EHOSTUNREACH|ECONNREFUSED/);
    expect(out.pc).toBe("ECONNREFUSED");
    expect(out.offTheList).toBe(403);

    await client.stopWorkspaceScript(workspaceId, "app");
    await expect.poll(() => page(port), UP).toBe("ECONNREFUSED");
    await expect.poll(() => readdir(path.join(daemon.gangerHome, "ports")), UP).toEqual([]);
  }, 60_000);

  test("loads when it listens on ::1 only", async () => {
    const port = await start("six");
    await expect.poll(() => page(port), UP).toBe("the page");
    await client.stopWorkspaceScript(workspaceId, "six");
  }, 60_000);
});
