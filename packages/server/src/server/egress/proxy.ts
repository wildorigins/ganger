import { rm } from "node:fs/promises";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import net from "node:net";
import type { Duplex } from "node:stream";

export interface EgressDecision {
  host: string;
  port: number;
  /** Who asked, from the proxy credentials Ganger gives each agent. */
  agentId: string | null;
}

export interface EgressProxyOptions {
  isAllowed: (host: string, port: number) => boolean;
  onRequest: (decision: EgressDecision, allowed: boolean) => void;
  /** A Unix socket for sandboxed agents, which have no network of their own. */
  socketPath?: string;
  connect?: (port: number, host: string) => net.Socket;
}

export interface EgressProxy {
  /** The TCP port on 127.0.0.1, also used inside the sandbox. */
  port: number;
  socketPath: string | null;
  close(): Promise<void>;
}

const REFUSAL_BODY = (host: string) =>
  `Ganger blocked ${host}. To let agents reach it, allow it in Ganger under Network.\n`;

/** The agent tag Ganger puts in the proxy URL as its user name. */
export function agentFromProxyAuthorization(header: string | undefined): string | null {
  if (!header?.toLowerCase().startsWith("basic ")) return null;
  try {
    const decoded = Buffer.from(header.slice(6).trim(), "base64").toString("utf8");
    const user = decodeURIComponent(decoded.split(":")[0] ?? "");
    return user && user !== "agent" ? user : null;
  } catch {
    return null;
  }
}

export function parseConnectTarget(
  target: string | undefined,
): { host: string; port: number } | null {
  if (!target) return null;
  const match = /^\[?([^\]]+?)\]?:(\d{1,5})$/.exec(target.trim());
  if (!match?.[1] || !match[2]) return null;
  const port = Number(match[2]);
  if (port < 1 || port > 65_535) return null;
  return { host: match[1].toLowerCase(), port };
}

/**
 * An HTTP proxy that lets requests through only to allowed hosts: CONNECT for
 * HTTPS and anything else tunnelled, absolute-URL requests for plain HTTP. It
 * listens on 127.0.0.1 and, for sandboxed agents, on a Unix socket.
 */
export async function startEgressProxy(options: EgressProxyOptions): Promise<EgressProxy> {
  const connect = options.connect ?? ((port: number, host: string) => net.connect(port, host));
  const sockets = new Set<net.Socket | Duplex>();

  const decide = (host: string, port: number, authorization: string | undefined) => {
    const decision = { host, port, agentId: agentFromProxyAuthorization(authorization) };
    const allowed = options.isAllowed(host, port);
    options.onRequest(decision, allowed);
    return allowed;
  };

  const server = http.createServer((req: IncomingMessage, res: ServerResponse) => {
    let target: URL;
    try {
      target = new URL(req.url ?? "");
    } catch {
      res.writeHead(400).end("Ganger's proxy only forwards absolute http:// URLs.\n");
      return;
    }
    if (target.protocol !== "http:") {
      res.writeHead(400).end("Use CONNECT for this address.\n");
      return;
    }
    const host = target.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    const port = Number(target.port || 80);
    if (!decide(host, port, req.headers["proxy-authorization"])) {
      res.writeHead(403, { "content-type": "text/plain" }).end(REFUSAL_BODY(host));
      return;
    }
    const headers = { ...req.headers };
    delete headers["proxy-authorization"];
    delete headers["proxy-connection"];
    const upstream = http.request(
      {
        host,
        port,
        method: req.method,
        path: `${target.pathname}${target.search}`,
        headers,
        createConnection: () => connect(port, host),
      },
      (upstreamRes) => {
        res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
        upstreamRes.pipe(res);
      },
    );
    upstream.on("error", () => {
      if (!res.headersSent) res.writeHead(502).end(`Could not reach ${host}.\n`);
      else res.destroy();
    });
    req.pipe(upstream);
  });

  server.on("connect", (req: IncomingMessage, client: Duplex, head: Buffer) => {
    sockets.add(client);
    client.once("close", () => sockets.delete(client));
    client.on("error", () => client.destroy());
    const target = parseConnectTarget(req.url);
    if (!target) {
      client.end("HTTP/1.1 400 Bad Request\r\n\r\n");
      return;
    }
    if (!decide(target.host, target.port, req.headers["proxy-authorization"])) {
      const body = REFUSAL_BODY(target.host);
      client.end(
        `HTTP/1.1 403 Forbidden\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`,
      );
      return;
    }
    const upstream = connect(target.port, target.host);
    sockets.add(upstream);
    upstream.once("close", () => sockets.delete(upstream));
    upstream.once("connect", () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length > 0) upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    upstream.on("error", () => {
      if (client.writable) client.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
      client.destroy();
    });
    client.once("close", () => upstream.destroy());
  });

  const tcp = await listen(server, { host: "127.0.0.1", port: 0 });
  let socketServer: net.Server | null = null;
  if (options.socketPath) {
    await rm(options.socketPath, { force: true });
    const socketPath = options.socketPath;
    const unixServer = net.createServer((socket) => server.emit("connection", socket));
    await new Promise<void>((resolve, reject) => {
      unixServer.once("error", reject);
      unixServer.listen(socketPath, () => resolve());
    });
    socketServer = unixServer;
  }

  return {
    port: tcp,
    socketPath: options.socketPath ?? null,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      server.closeAllConnections();
      await Promise.all([
        new Promise<void>((resolve) => server.close(() => resolve())),
        socketServer
          ? new Promise<void>((resolve) => socketServer?.close(() => resolve()))
          : Promise.resolve(),
      ]);
      if (options.socketPath) await rm(options.socketPath, { force: true });
    },
  };
}

function listen(server: http.Server, address: { host: string; port: number }): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(address.port, address.host, () => {
      const bound = server.address();
      resolve(bound && typeof bound === "object" ? bound.port : address.port);
    });
  });
}
