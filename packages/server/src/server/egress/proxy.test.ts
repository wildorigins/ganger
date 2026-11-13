import { createServer, request, type Server } from "node:http";
import net from "node:net";
import { afterEach, describe, expect, test } from "vitest";

import {
  agentFromProxyAuthorization,
  parseConnectTarget,
  startEgressProxy,
  type EgressDecision,
  type EgressProxy,
} from "./proxy.js";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});

async function target(): Promise<number> {
  const server: Server = createServer((_req, res) => res.end("hello"));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  cleanups.push(() => new Promise((resolve) => server.close(() => resolve())));
  const address = server.address();
  return typeof address === "object" && address ? address.port : 0;
}

async function proxyAllowing(hosts: string[]) {
  const decisions: Array<EgressDecision & { allowed: boolean }> = [];
  const proxy: EgressProxy = await startEgressProxy({
    isAllowed: (host) => hosts.includes(host),
    onRequest: (decision, allowed) => decisions.push({ ...decision, allowed }),
  });
  cleanups.push(() => proxy.close());
  return { proxy, decisions };
}

const auth = `Basic ${Buffer.from("agent-7:x").toString("base64")}`;

function viaConnect(proxyPort: number, to: string): Promise<{ status: string; body: string }> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(proxyPort, "127.0.0.1", () => {
      socket.write(`CONNECT ${to} HTTP/1.1\r\nHost: ${to}\r\nProxy-Authorization: ${auth}\r\n\r\n`);
    });
    let data = "";
    socket.on("data", (chunk) => {
      data += chunk.toString();
      if (data.includes("\r\n\r\n") && data.startsWith("HTTP/1.1 200")) {
        socket.write("GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n");
      }
    });
    socket.on("end", () => resolve({ status: data.split("\r\n")[0] ?? "", body: data }));
    socket.on("error", reject);
  });
}

function viaPlainHttp(proxyPort: number, url: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port: proxyPort, path: url, headers: { "proxy-authorization": auth } },
      (res) => {
        let body = "";
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
      },
    );
    req.on("error", reject);
    req.end();
  });
}

describe("the egress proxy", () => {
  test("tunnels to an allowed host and records which agent asked", async () => {
    const port = await target();
    const { proxy, decisions } = await proxyAllowing(["127.0.0.1"]);
    const result = await viaConnect(proxy.port, `127.0.0.1:${port}`);
    expect(result.status).toBe("HTTP/1.1 200 Connection Established");
    expect(result.body).toContain("hello");
    expect(decisions).toEqual([{ host: "127.0.0.1", port, agentId: "agent-7", allowed: true }]);
  });

  test("refuses a host that is not on the list and says how to allow it", async () => {
    const port = await target();
    const { proxy, decisions } = await proxyAllowing([]);
    const result = await viaConnect(proxy.port, `127.0.0.1:${port}`);
    expect(result.status).toBe("HTTP/1.1 403 Forbidden");
    expect(result.body).toContain("Ganger blocked 127.0.0.1");
    expect(result.body).not.toContain("hello");
    expect(decisions[0]).toMatchObject({ host: "127.0.0.1", allowed: false });
  });

  test("forwards plain HTTP to allowed hosts only", async () => {
    const port = await target();
    const allowing = await proxyAllowing(["127.0.0.1"]);
    expect(await viaPlainHttp(allowing.proxy.port, `http://127.0.0.1:${port}/`)).toEqual({
      status: 200,
      body: "hello",
    });
    const refusing = await proxyAllowing([]);
    const refused = await viaPlainHttp(refusing.proxy.port, `http://127.0.0.1:${port}/`);
    expect(refused.status).toBe(403);
  });

  test("reads the agent from its proxy credentials", () => {
    expect(agentFromProxyAuthorization(auth)).toBe("agent-7");
    expect(agentFromProxyAuthorization(`Basic ${Buffer.from("agent:x").toString("base64")}`)).toBe(
      null,
    );
    expect(agentFromProxyAuthorization(undefined)).toBeNull();
    expect(parseConnectTarget("[::1]:443")).toEqual({ host: "::1", port: 443 });
    expect(parseConnectTarget("example.com:99999")).toBeNull();
    expect(parseConnectTarget("example.com")).toBeNull();
  });
});
