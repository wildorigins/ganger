import type { IncomingMessage, RequestListener } from "node:http";
import type { Server as HttpServer } from "node:http";
import type { Duplex } from "node:stream";
import type { Logger } from "pino";
import type { ConnectedHosts, HostActor } from "../connected-hosts/index.js";
import { LinkSocket, type LinkedDevice } from "./link-socket.js";

export {
  LinkSocket,
  LinkStreamError,
  type IncomingStream,
  type LinkedDevice,
  type LinkPacket,
} from "./link-socket.js";

/** Hosts this service adds are its own: the user can switch one off, and unlinking removes it. */
const LINK_ACTOR: HostActor = { sourceId: "wildos-link", manageSources: false };

export function linkConnection(deviceId: string): string {
  return `link://${deviceId}`;
}

/**
 * The devices linked to this PC in Wild OS. Another PC with Ganger becomes a connected host by
 * itself, and its connections here are let in on the link's word, since the link checked its key.
 */
export class LinkedDevices {
  readonly socket: LinkSocket;
  private readonly fromLink = new WeakMap<object, string>();
  private hosts: ConnectedHosts | null = null;
  private registering: Promise<void> = Promise.resolve();
  private readonly wasUsable = new Set<string>();

  constructor(
    gangerHome: string,
    private readonly logger: Logger,
    linkedPcs = true,
  ) {
    this.socket = new LinkSocket(gangerHome, logger, linkedPcs);
  }

  readonly openHost = (deviceId: string): Promise<Duplex> =>
    this.socket.open(deviceId, { kind: "host" });

  /** The paired PC behind a request, or null when it did not come over the link. */
  readonly deviceOf = (request: Pick<IncomingMessage, "socket">): string | null =>
    this.fromLink.get(request.socket) ?? null;

  /** Another PC gets Ganger's session and nothing else that answers on this PC's own address. */
  readonly onlySessions: RequestListener = (request, response) => {
    response.writeHead(403).end();
    request.socket.end();
  };

  attach(httpServer: HttpServer): void {
    this.socket.handle("host", ({ deviceId, socket }) => {
      this.fromLink.set(socket, deviceId);
      httpServer.emit("connection", socket);
    });
  }

  async start(hosts: ConnectedHosts): Promise<void> {
    this.hosts = hosts;
    this.socket.onDevices((devices) => this.follow(devices));
    await this.socket.start();
  }

  async stop(): Promise<void> {
    this.hosts = null;
    await this.socket.stop();
    await this.registering;
  }

  private follow(devices: readonly LinkedDevice[]): void {
    this.registering = this.registering
      .then(() => this.register(devices))
      .catch((error: unknown) =>
        this.logger.warn({ err: error }, "Could not follow the linked devices"),
      );
  }

  private async register(devices: readonly LinkedDevice[]): Promise<void> {
    const hosts = this.hosts;
    if (!hosts) return;
    const pcs = devices.filter((device) => device.type !== "phone" && device.ganger);
    const known = (await hosts.list()).hosts.filter(
      (host) => host.source.id === LINK_ACTOR.sourceId,
    );
    for (const host of known) {
      if (devices.some((device) => device.id === host.source.key)) continue;
      await hosts.remove(host.registrationId, LINK_ACTOR);
    }
    for (const pc of pcs) {
      const host = known.find((entry) => entry.source.key === pc.id);
      if (!host) {
        await hosts.add(
          { connection: linkConnection(pc.id), label: pc.name, sourceKey: pc.id },
          LINK_ACTOR,
        );
      } else if (host.enabled && pc.usable && !this.wasUsable.has(pc.id)) {
        // Back in reach: connect now rather than at the end of a long retry.
        await hosts.retry(host.registrationId);
      }
    }
    this.wasUsable.clear();
    for (const pc of pcs) if (pc.usable) this.wasUsable.add(pc.id);
  }
}
