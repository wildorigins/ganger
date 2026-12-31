import { rm } from "node:fs/promises";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import net from "node:net";
import type { Duplex } from "node:stream";

import { isFromThisPc } from "../this-pc-only.js";

export interface EgressDecision {
  host: string;
  port: number;
  /** Who asked, from the proxy credentials Ganger gives each agent. */
  agentId: string | null;
}

/** The name job terminals use. They run what the user types, so they are never asked about. */
export const TERMINAL_TAG = "terminal";

export interface EgressProxyOptions {
  isAllowed: (host: string, agentId: string | null) => boolean;
  /** Checks the credentials an agent was started with. Without it the name alone is believed. */
  isProof?: (agentId: string, proof: string) => boolean;
  /**
   * Asks the user about a refused address, for as long as `signal` lasts. Resolves to whether the
   * request may go through after all.
   */
  ask?: (agentId: string, host: string, signal: AbortSignal) => Promise<boolean>;
  /** A port on this PC the proxy never connects to: the daemon's, which knows agents by socket. */
  closedPort?: () => number | null;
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

const MAX_EARLY_BYTES = 64 * 1024;

const REFUSAL_BODY = (host: string) =>
  `Ganger blocked ${host}. To let agents reach it, allow it in Ganger under Network.\n`;

/** The agent tag Ganger puts in the proxy URL as its user name. */
export function agentFromProxyAuthorization(
  header: string | undefined,
  isProof?: (agentId: string, proof: string) => boolean,
): string | null {
  if (!header?.toLowerCase().startsWith("basic ")) return null;
  try {
    const decoded = Buffer.from(header.slice(6).trim(), "base64").toString("utf8");
    const [name = "", proof = ""] = decoded.split(":");
    const user = decodeURIComponent(name);
    if (!user || user === "agent") return null;
    return user === TERMINAL_TAG || !isProof || isProof(user, proof) ? user : null;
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

function hostOf(target: URL): string {
  return target.hostname.replace(/^\[|\]$/g, "").toLowerCase();
}

function portOf(target: URL): number {
  return Number(target.port || 80);
}

/**
 * Reads a tunnel's client while its request is held, since a hang-up only shows on a stream that
 * is being read. Returns what arrived so far and stops reading.
 */
function readWhileHeld(client: Duplex, head: Buffer): () => Buffer {
  const chunks = [head];
  const onData = (chunk: Buffer) => {
    chunks.push(chunk);
    // Clients wait for the answer before they send more than this.
    if (Buffer.concat(chunks).length > MAX_EARLY_BYTES) client.pause();
  };
  const onEnd = () => client.destroy();
  client.on("data", onData);
  client.once("end", onEnd);
  return () => {
    client.off("data", onData);
    client.off("end", onEnd);
    client.pause();
    return Buffer.concat(chunks);
  };
}

/** A connection to loopback, or to an address of this PC's own. */
function isThisPc(socket: net.Socket): boolean {
  return isFromThisPc(socket.remoteAddress) || socket.remoteAddress === socket.localAddress;
}

/**
 * An HTTP proxy that lets requests through only to allowed hosts: CONNECT for
 * HTTPS and anything else tunnelled, absolute-URL requests for plain HTTP. It
 * listens on 127.0.0.1 and, for sandboxed agents, on a Unix socket.
 */
export async function startEgressProxy(options: EgressProxyOptions): Promise<EgressProxy> {
  const open = options.connect ?? ((port: number, host: string) => net.connect(port, host));
  const connect = (port: number, host: string) => {
    const socket = open(port, host);
    // Checked on the connection, not the name: any name can resolve to this PC.
    socket.prependOnceListener("connect", () => {
      if (port === options.closedPort?.() && isThisPc(socket)) {
        socket.destroy(new Error("The daemon is not reached through the proxy"));
      }
    });
    return socket;
  };
  const sockets = new Set<net.Socket | Duplex>();

  /** Settles at once unless the user is asked, so an allowed request never waits a turn. */
  const decide = (
    target: { host: string; port: number },
    req: IncomingMessage,
    client: Duplex,
    then: (allowed: boolean) => void,
  ) => {
    const { host, port } = target;
    const agentId = agentFromProxyAuthorization(
      req.headers["proxy-authorization"],
      options.isProof,
    );
    const settle = (allowed: boolean) => {
      options.onRequest({ host, port, agentId }, allowed);
      then(allowed);
    };
    if (options.isAllowed(host, agentId)) return settle(true);
    if (!options.ask || !agentId || agentId === TERMINAL_TAG) return settle(false);
    const gone = new AbortController();
    const leave = () => gone.abort();
    client.once("close", leave);
    options
      .ask(agentId, host, gone.signal)
      .catch(() => false)
      .then((allowed) => {
        client.off("close", leave);
        return settle(allowed);
      })
      .catch(() => client.destroy());
  };

  const forward = (target: URL, req: IncomingMessage, res: ServerResponse) => {
    const host = hostOf(target);
    const port = portOf(target);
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
  };

  const tunnel = (target: { host: string; port: number }, client: Duplex, head: Buffer) => {
    const upstream = connect(target.port, target.host);
    sockets.add(upstream);
    upstream.once("close", () => sockets.delete(upstream));
    upstream.once("connect", () => {
      if (upstream.destroyed) return;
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
    const host = hostOf(target);
    decide({ host, port: portOf(target) }, req, req.socket, (allowed) => {
      if (allowed) forward(target, req, res);
      else res.writeHead(403, { "content-type": "text/plain" }).end(REFUSAL_BODY(host));
    });
  });

  server.on("connect", (req: IncomingMessage, client: Duplex, head: Buffer) => {
    const early = readWhileHeld(client, head);
    sockets.add(client);
    client.once("close", () => sockets.delete(client));
    client.on("error", () => client.destroy());
    const target = parseConnectTarget(req.url);
    if (!target) {
      client.end("HTTP/1.1 400 Bad Request\r\n\r\n");
      return;
    }
    decide(target, req, client, (allowed) => {
      const sent = early();
      if (client.destroyed) return;
      if (allowed) tunnel(target, client, sent);
      else {
        const body = REFUSAL_BODY(target.host);
        client.end(
          `HTTP/1.1 403 Forbidden\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`,
        );
      }
    });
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
