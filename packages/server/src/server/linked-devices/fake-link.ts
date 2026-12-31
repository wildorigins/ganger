import net from "node:net";
import path from "node:path";
import { readLines } from "./lines.js";
import { LINK_SOCKET_NAME, type LinkedDevice, type LinkPacket } from "./link-socket.js";

interface FakeDevice {
  id: string;
  name: string;
  type: LinkedDevice["type"];
  gangerHome?: string;
}

/**
 * Stands in for Wild OS Link in tests: two or more Ganger folders joined by plain sockets, and a
 * switch that drops every stream the way a lost link does.
 */
export class FakeLink {
  private readonly controls = new Map<string, net.Socket>();
  private readonly streams = new Set<net.Socket>();
  private connected = true;
  /** Bytes let through before the link drops by itself; null for no limit. */
  dropAfterBytes: number | null = null;
  readonly packets: Array<{ from: string; to: string; packet: LinkPacket }> = [];

  constructor(private readonly devices: readonly FakeDevice[]) {}

  async start(): Promise<void> {
    for (const device of this.devices) {
      if (!device.gangerHome) continue;
      const control = await dial(device.gangerHome);
      control.on("error", () => undefined);
      control.write(`${JSON.stringify({ type: "control", version: 1 })}\n`);
      this.controls.set(device.id, control);
      readLines(control, (line) => void this.hear(device, JSON.parse(line)));
    }
    this.announce();
  }

  stop(): void {
    this.dropStreams();
    for (const control of this.controls.values()) control.destroy();
    this.controls.clear();
  }

  setConnected(connected: boolean): void {
    this.connected = connected;
    if (!connected) this.dropStreams();
    this.announce();
  }

  dropStreams(): void {
    for (const stream of this.streams) stream.destroy();
    this.streams.clear();
  }

  /** Opens a stream the way a phone does. */
  async openFrom(from: string, to: string, first: Record<string, unknown>): Promise<net.Socket> {
    const sender = this.find(from);
    const target = this.find(to);
    const socket = await dial(target.gangerHome!);
    socket.on("error", () => undefined);
    this.streams.add(socket);
    socket.write(
      `${JSON.stringify({ type: "incoming", device: sender.id, name: sender.name, deviceType: sender.type, first })}\n`,
    );
    return socket;
  }

  private find(id: string): FakeDevice {
    return this.devices.find((device) => device.id === id)!;
  }

  private announce(): void {
    for (const [id, control] of this.controls) {
      const self = this.find(id);
      const devices = this.devices
        .filter((device) => device.id !== id)
        .map((device) => ({
          id: device.id,
          name: device.name,
          type: device.type,
          connected: this.connected,
          via: this.connected ? "network" : null,
          ganger: true,
          usable: this.connected,
        }));
      const message = { type: "devices", self: { id, name: self.name, type: self.type }, devices };
      control.write(`${JSON.stringify(message)}\n`);
    }
  }

  private async hear(
    from: FakeDevice,
    message: {
      type: string;
      stream: number;
      device: string;
      first: Record<string, unknown>;
      packet: LinkPacket;
    },
  ): Promise<void> {
    if (message.type === "packet") {
      this.packets.push({ from: from.id, to: message.device, packet: message.packet });
      const target = this.controls.get(message.device);
      target?.write(
        `${JSON.stringify({ type: "packet", device: from.id, packet: message.packet })}\n`,
      );
      return;
    }
    if (message.type !== "open") return;
    const isOpen = Boolean(this.find(message.device).gangerHome);
    if (!this.connected || !isOpen) {
      const error = this.connected ? "refused" : "offline";
      const failed = { type: "failed", stream: message.stream, error };
      this.controls.get(from.id)?.write(`${JSON.stringify(failed)}\n`);
      return;
    }
    const there = await this.openFrom(from.id, message.device, message.first);
    const here = await dial(from.gangerHome!);
    here.on("error", () => undefined);
    this.streams.add(here);
    here.write(`${JSON.stringify({ type: "stream", stream: message.stream })}\n`);
    this.count(here);
    here.pipe(there);
    there.pipe(here);
    joinEnds(here, there);
    joinEnds(there, here);
  }

  private count(socket: net.Socket): void {
    socket.on("data", (data: Buffer) => {
      if (this.dropAfterBytes === null) return;
      this.dropAfterBytes -= data.length;
      if (this.dropAfterBytes > 0) return;
      this.dropAfterBytes = null;
      this.setConnected(false);
    });
  }
}

/** One side cut off takes the other with it; a side that finished lets the rest through first. */
function joinEnds(one: net.Socket, other: net.Socket): void {
  one.once("close", () => {
    if (!one.readableEnded) other.destroy();
  });
}

async function dial(gangerHome: string): Promise<net.Socket> {
  const socket = net.connect({
    path: path.join(gangerHome, LINK_SOCKET_NAME),
    allowHalfOpen: true,
  });
  await new Promise<void>((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("error", reject);
  });
  return socket;
}
