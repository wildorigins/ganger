import { rm } from "node:fs/promises";
import type { Server as HttpServer } from "node:http";
import net from "node:net";

import { isLoopbackAddress, isWildcardAddress, stripBrackets } from "./device-access.js";
import type { ListenTarget } from "./listen-target.js";
import { isFromThisPc } from "./this-pc-only.js";

/**
 * Owns the daemon's listening sockets. The HTTP server never listens itself:
 * each accepted connection is handed to it, so the address can change while
 * the daemon runs without dropping the sessions this PC already has open.
 *
 * When the daemon listens on one specific address (a VPN address), a second
 * socket on 127.0.0.1 with the same port keeps this PC's own app, CLI and
 * agents connected, since the HTTP API and plain sessions answer loopback only.
 */
export class DaemonListener {
  private primary: { server: net.Server; target: ListenTarget } | null = null;
  private loopback: net.Server | null = null;
  private readonly extraSockets: Array<{ server: net.Server; path: string }> = [];
  private readonly sockets = new Set<net.Socket>();
  private readonly agentSockets = new WeakSet<object>();

  constructor(private readonly httpServer: HttpServer) {}

  /** The address the daemon listens on, with the port it was given. */
  get target(): ListenTarget | null {
    return this.primary?.target ?? null;
  }

  /** Where a client on this PC connects: the loopback socket when there is one. */
  get localTarget(): ListenTarget | null {
    const target = this.target;
    if (!target || target.type !== "tcp" || !this.loopback) return target;
    return { type: "tcp", host: "127.0.0.1", port: target.port };
  }

  async listen(target: ListenTarget): Promise<ListenTarget> {
    if (this.primary) throw new Error("The daemon is already listening");
    return this.open(target);
  }

  /**
   * Moves the daemon to another TCP address on the same port. Connections from
   * other devices that the new address would not accept are closed, so turning
   * access off takes effect at once. On failure the old address is restored.
   */
  async rebind(next: ListenTarget): Promise<ListenTarget> {
    const previous = this.primary?.target;
    if (!previous || previous.type !== "tcp" || next.type !== "tcp") {
      throw new Error("Only a daemon listening on a TCP port can change its address");
    }
    await this.closeListeners();
    try {
      const bound = await this.open(next);
      this.dropDevicesOutside(bound);
      return bound;
    } catch (error) {
      await this.closeListeners();
      await this.open(previous);
      throw error;
    }
  }

  /**
   * Also accepts connections on a Unix socket, which sandboxed agents reach
   * through the shared filesystem. It stays when the TCP address changes. The
   * sandbox has no other way to the daemon, so whoever comes in here is an agent.
   */
  async addAgentSocket(socketPath: string): Promise<void> {
    await rm(socketPath, { force: true });
    const server = this.createForwardingServer((socket) => this.agentSockets.add(socket));
    await listenOn(server, { path: socketPath });
    this.extraSockets.push({ server, path: socketPath });
  }

  isAgentSocket(socket: object): boolean {
    return this.agentSockets.has(socket);
  }

  async close(): Promise<void> {
    await this.closeListeners();
    for (const extra of this.extraSockets.splice(0)) {
      await closeServer(extra.server);
      await rm(extra.path, { force: true });
    }
    for (const socket of this.sockets) socket.destroy();
    this.sockets.clear();
  }

  private async open(target: ListenTarget): Promise<ListenTarget> {
    const server = this.createForwardingServer();
    if (target.type === "tcp") {
      await listenOn(server, { host: target.host, port: target.port });
      const address = server.address();
      const port = address && typeof address === "object" ? address.port : target.port;
      const bound: ListenTarget = { type: "tcp", host: target.host, port };
      this.primary = { server, target: bound };
      if (needsLoopbackCompanion(target.host)) {
        const loopback = this.createForwardingServer();
        try {
          await listenOn(loopback, { host: "127.0.0.1", port });
        } catch (error) {
          this.primary = null;
          await closeServer(server);
          throw error;
        }
        this.loopback = loopback;
      }
      return bound;
    }
    if (target.type === "socket") await rm(target.path, { force: true });
    await listenOn(server, { path: target.path });
    this.primary = { server, target };
    return target;
  }

  private createForwardingServer(onSocket?: (socket: net.Socket) => void): net.Server {
    return net.createServer((socket) => {
      onSocket?.(socket);
      this.sockets.add(socket);
      socket.once("close", () => this.sockets.delete(socket));
      this.httpServer.emit("connection", socket);
    });
  }

  private async closeListeners(): Promise<void> {
    const servers = [this.primary?.server, this.loopback].filter(
      (server): server is net.Server => server !== undefined && server !== null,
    );
    this.primary = null;
    this.loopback = null;
    await Promise.all(servers.map(closeServer));
  }

  private dropDevicesOutside(target: ListenTarget): void {
    for (const socket of this.sockets) {
      if (isFromThisPc(socket.remoteAddress)) continue;
      if (acceptsLocalAddress(target, socket.localAddress)) continue;
      socket.destroy();
    }
  }
}

function needsLoopbackCompanion(host: string): boolean {
  const bare = stripBrackets(host);
  return bare !== "localhost" && !isLoopbackAddress(bare) && !isWildcardAddress(bare);
}

function acceptsLocalAddress(target: ListenTarget, localAddress: string | undefined): boolean {
  if (target.type !== "tcp") return false;
  if (isWildcardAddress(target.host)) return true;
  if (!localAddress) return false;
  return normalizeAddress(localAddress) === normalizeAddress(target.host);
}

function normalizeAddress(address: string): string {
  const bare = stripBrackets(address).toLowerCase();
  return bare.startsWith("::ffff:") ? bare.slice("::ffff:".length) : bare;
}

function listenOn(
  server: net.Server,
  options: { host: string; port: number } | { path: string },
): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error) => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = () => {
      server.off("error", onError);
      resolve();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(options);
  });
}

/**
 * Stops accepting on the address without waiting for the server's connections
 * to end: those were handed to the HTTP server and outlive the listener. The
 * address is free once the handle has closed, a turn of the event loop later.
 */
async function closeServer(server: net.Server): Promise<void> {
  if (server.listening) server.close();
  await new Promise<void>((resolve) => setImmediate(resolve));
}
