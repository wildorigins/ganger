import { chmod, rm } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import type { Logger } from "pino";
import { z } from "zod";
import { readFirstLine, readLines } from "./lines.js";

/**
 * Wild OS Link's side of Ganger: the devices paired with this PC, and byte streams to and from
 * them over the link's own encryption. Wild OS Link connects to a socket in Ganger's folder, which
 * sandboxed agents can't see, so whoever is on it is Wild OS Link.
 */
export const LINK_SOCKET_NAME = "link.sock";

const LinkedDeviceSchema = z.object({
  id: z.string().min(1).max(128),
  name: z.string().max(256).default(""),
  type: z.enum(["phone", "laptop", "desktop"]).catch("desktop"),
  connected: z.boolean().default(false),
  via: z.enum(["network", "vpn"]).nullable().catch(null),
  /** A PC with Ganger on it, or a phone with its Ganger switch on. */
  ganger: z.boolean().default(false),
  /** Connected, and Ganger is on for it at both ends. */
  usable: z.boolean().default(false),
});
export type LinkedDevice = z.infer<typeof LinkedDeviceSchema>;

const LinkSelfSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.enum(["laptop", "desktop"]).catch("desktop"),
});
export type LinkSelf = z.infer<typeof LinkSelfSchema>;

const PacketSchema = z.object({
  type: z.string().startsWith("wildos.ganger."),
  body: z.record(z.string(), z.unknown()).default({}),
});
export type LinkPacket = z.infer<typeof PacketSchema>;

const FromLinkSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("devices"),
    self: LinkSelfSchema,
    devices: z.array(LinkedDeviceSchema),
  }),
  z.object({ type: z.literal("packet"), device: z.string(), packet: PacketSchema }),
  z.object({ type: z.literal("failed"), stream: z.number(), error: z.string() }),
]);

const FirstLineSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("control"), version: z.number() }),
  z.object({ type: z.literal("stream"), stream: z.number() }),
  z.object({
    type: z.literal("incoming"),
    device: z.string(),
    name: z.string().default(""),
    deviceType: z.string().default(""),
    first: z.object({ kind: z.string() }).passthrough(),
  }),
]);

export type LinkStreamKind = "phone" | "preview" | "host" | "share";
export interface IncomingStream {
  deviceId: string;
  first: { kind: string } & Record<string, unknown>;
  socket: net.Socket;
}

export type LinkFailure = "offline" | "off" | "refused";

export class LinkStreamError extends Error {
  constructor(readonly code: LinkFailure) {
    super(
      {
        offline: "That device is out of reach.",
        off: "Ganger is switched off for that device.",
        refused: "Ganger isn't open on that device.",
      }[code],
    );
    this.name = "LinkStreamError";
  }
}

const PHONE_KINDS = new Set<string>(["phone", "preview"] satisfies LinkStreamKind[]);
const OPEN_TIMEOUT_MS = 15_000;
const FIRST_LINE_TIMEOUT_MS = 10_000;

interface PendingOpen {
  deviceId: string;
  resolve: (socket: net.Socket) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

export class LinkSocket {
  private server: net.Server | null = null;
  private control: net.Socket | null = null;
  private self: LinkSelf | null = null;
  private devices: LinkedDevice[] = [];
  /** The devices as Wild OS Link told them, before what this PC allows. */
  private told: LinkedDevice[] = [];
  private openToOthers = true;
  private readonly streams = new Set<net.Socket>();
  private nextStream = 1;
  private readonly opening = new Map<number, PendingOpen>();
  private readonly sockets = new Set<net.Socket>();
  private readonly deviceListeners = new Set<(devices: readonly LinkedDevice[]) => void>();
  private readonly packetListeners = new Set<(deviceId: string, packet: LinkPacket) => void>();
  private readonly handlers = new Map<string, (stream: IncomingStream) => void>();
  readonly path: string;

  constructor(
    gangerHome: string,
    private readonly logger: Pick<Logger, "warn" | "debug">,
    private readonly linkedPcs = true,
  ) {
    this.path = path.join(gangerHome, LINK_SOCKET_NAME);
  }

  async start(): Promise<void> {
    await rm(this.path, { force: true });
    const server = net.createServer({ allowHalfOpen: true }, (socket) => void this.accept(socket));
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(this.path, () => {
        server.off("error", reject);
        resolve();
      });
    });
    await chmod(this.path, 0o600);
    this.server = server;
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    for (const [stream] of this.opening) this.failOpen(stream, "offline");
    for (const socket of this.sockets) socket.destroy();
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(this.path, { force: true });
  }

  /**
   * Whether linked devices may use this PC's Ganger at all. Closing ends what they have open, and
   * to everything that asks they are devices without Ganger until it opens again.
   */
  setOpenToOthers(open: boolean): void {
    if (this.openToOthers === open) return;
    this.openToOthers = open;
    if (!open) {
      for (const [stream] of this.opening) this.failOpen(stream, "off");
      for (const socket of this.streams) socket.destroy();
    }
    this.setDevices(this.told);
  }

  /** This PC as its linked devices know it, once Wild OS Link has said hello. */
  get thisDevice(): LinkSelf | null {
    return this.self;
  }

  /** This PC as its linked devices know it, once Wild OS Link has said. */
  selfDevice(): LinkSelf | null {
    return this.self;
  }

  list(): readonly LinkedDevice[] {
    return this.devices;
  }

  device(id: string): LinkedDevice | null {
    return this.devices.find((device) => device.id === id) ?? null;
  }

  onDevices(listener: (devices: readonly LinkedDevice[]) => void): () => void {
    this.deviceListeners.add(listener);
    return () => this.deviceListeners.delete(listener);
  }

  onPacket(listener: (deviceId: string, packet: LinkPacket) => void): () => void {
    this.packetListeners.add(listener);
    return () => this.packetListeners.delete(listener);
  }

  /** Who answers the streams a device opens here. A kind nobody answers is closed. */
  handle(kind: LinkStreamKind, handler: (stream: IncomingStream) => void): void {
    this.handlers.set(kind, handler);
  }

  /** Sends over the device's open session. False when it has none, and nothing is kept for later. */
  send(deviceId: string, packet: LinkPacket): boolean {
    if (!this.control || !this.device(deviceId)?.usable) return false;
    this.tell({ type: "packet", device: deviceId, packet });
    return true;
  }

  open(deviceId: string, first: { kind: LinkStreamKind } & Record<string, unknown>) {
    return new Promise<net.Socket>((resolve, reject) => {
      const device = this.device(deviceId);
      if (!this.control || !device?.connected) {
        reject(new LinkStreamError("offline"));
        return;
      }
      if (!device.usable) {
        reject(new LinkStreamError("off"));
        return;
      }
      const stream = this.nextStream++;
      const timer = setTimeout(() => this.failOpen(stream, "offline"), OPEN_TIMEOUT_MS);
      timer.unref();
      this.opening.set(stream, { deviceId, resolve, reject, timer });
      this.tell({ type: "open", stream, device: deviceId, first });
    });
  }

  private tell(message: unknown): void {
    this.control?.write(`${JSON.stringify(message)}\n`);
  }

  private failOpen(stream: number, code: LinkFailure): void {
    const pending = this.opening.get(stream);
    if (!pending) return;
    this.opening.delete(stream);
    clearTimeout(pending.timer);
    pending.reject(new LinkStreamError(code));
  }

  private async accept(socket: net.Socket): Promise<void> {
    this.sockets.add(socket);
    socket.once("close", () => this.sockets.delete(socket));
    // The one who takes the stream adds its own; this keeps an early reset from being unhandled.
    socket.on("error", (error) => this.logger.debug({ err: error }, "A link stream ended early"));
    const line = await readFirstLine(socket, FIRST_LINE_TIMEOUT_MS).catch(() => null);
    const first = line === null ? null : FirstLineSchema.safeParse(parseJson(line));
    if (!first?.success) {
      socket.destroy();
      return;
    }
    switch (first.data.type) {
      case "control":
        this.takeControl(socket);
        return;
      case "stream":
        this.finishOpen(first.data.stream, socket);
        return;
      case "incoming": {
        const handler = this.handlers.get(first.data.first.kind);
        const known = this.device(first.data.device);
        if (!this.openToOthers && known?.type === "phone" && first.data.first.kind === "phone") {
          // So the phone can say why, rather than that Ganger is not running.
          socket.end(`${JSON.stringify({ event: "off", data: {} })}\n`);
          return;
        }
        if (!handler || !known?.usable || !mayOpen(known, first.data.first.kind)) {
          socket.destroy();
          return;
        }
        if (first.data.first.kind !== "preview") endTogether(socket);
        this.track(socket);
        handler({ deviceId: known.id, first: first.data.first, socket });
      }
    }
  }

  private finishOpen(stream: number, socket: net.Socket): void {
    const pending = this.opening.get(stream);
    if (!pending) {
      socket.destroy();
      return;
    }
    this.opening.delete(stream);
    clearTimeout(pending.timer);
    endTogether(socket);
    this.track(socket);
    pending.resolve(socket);
  }

  private track(socket: net.Socket): void {
    this.streams.add(socket);
    socket.once("close", () => this.streams.delete(socket));
  }

  /** A new control connection replaces the old one: Wild OS Link was started again. */
  private takeControl(socket: net.Socket): void {
    endTogether(socket);
    this.control?.destroy();
    this.control = socket;
    socket.once("close", () => {
      if (this.control !== socket) return;
      this.control = null;
      for (const [stream] of this.opening) this.failOpen(stream, "offline");
      this.setDevices(
        this.told.map((device) => ({ ...device, connected: false, usable: false, via: null })),
      );
    });
    readLines(socket, (line) => {
      if (this.control === socket) this.hear(line);
    });
  }

  private hear(line: string): void {
    const parsed = FromLinkSchema.safeParse(parseJson(line));
    if (!parsed.success) return;
    const message = parsed.data;
    switch (message.type) {
      case "devices":
        this.self = message.self;
        this.setDevices(message.devices);
        return;
      case "packet":
        if (!this.device(message.device)?.usable) return;
        for (const listener of this.packetListeners) listener(message.device, message.packet);
        return;
      case "failed":
        this.failOpen(message.stream, asFailure(message.error));
    }
  }

  /** A device this PC keeps out is as good as one without Ganger, for every path that asks. */
  private setDevices(told: LinkedDevice[]): void {
    this.told = told;
    this.devices = told.map((device) =>
      this.openToOthers && (this.linkedPcs || device.type === "phone")
        ? device
        : { ...device, ganger: false, usable: false },
    );
    for (const listener of this.deviceListeners) listener(this.devices);
  }
}

/** A phone's streams answer to phones only, and another PC's to PCs. */
function mayOpen(device: LinkedDevice, kind: string): boolean {
  return (device.type === "phone") === PHONE_KINDS.has(kind);
}

/**
 * A dropped link reads as the other end having finished. Only a preview page's connection may
 * finish one way and go on the other; everywhere else the stream is over.
 */
function endTogether(socket: net.Socket): void {
  socket.allowHalfOpen = false;
}

function asFailure(error: string): LinkFailure {
  return error === "off" || error === "refused" ? error : "offline";
}

function parseJson(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}
