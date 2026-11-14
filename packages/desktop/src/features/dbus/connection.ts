import net from "node:net";
import { EventEmitter } from "node:events";
import {
  marshalMessage,
  MESSAGE_TYPE,
  NO_REPLY_EXPECTED,
  unmarshalMessage,
  type DbusMessage,
  type DbusValue,
} from "./wire.js";

/**
 * A connection to the user's session bus, written out rather than taken from a package so
 * Ganger adds no dependency for the few calls desktop notifications make.
 */

const BUS = {
  destination: "org.freedesktop.DBus",
  path: "/org/freedesktop/DBus",
  interface: "org.freedesktop.DBus",
};

const CALL_TIMEOUT_MS = 10_000;

export interface MethodCall {
  destination: string;
  path: string;
  interface: string;
  member: string;
  signature?: string;
  body?: DbusValue[];
}

/** Where the session bus listens: DBUS_SESSION_BUS_ADDRESS, else the systemd user bus. */
export function resolveSessionBusPath(
  address: string | undefined = process.env.DBUS_SESSION_BUS_ADDRESS,
  uid: number | undefined = process.getuid?.(),
): string | null {
  for (const entry of (address ?? "").split(";")) {
    if (!entry.startsWith("unix:")) continue;
    const params = new Map(
      entry
        .slice("unix:".length)
        .split(",")
        .map((pair) => {
          const at = pair.indexOf("=");
          return [pair.slice(0, at), decodeURIComponent(pair.slice(at + 1))] as const;
        }),
    );
    const path = params.get("path");
    if (path) return path;
    // An abstract socket has no file; Node reaches it by a leading NUL.
    const abstract = params.get("abstract");
    if (abstract) return `\0${abstract}`;
  }
  return uid === undefined ? null : `/run/user/${uid}/bus`;
}

export class DbusConnection extends EventEmitter {
  private serial = 0;
  private buffer = Buffer.alloc(0);
  private readonly pending = new Map<
    number,
    { resolve: (body: DbusValue[]) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }
  >();
  private closed = false;
  uniqueName = "";

  private constructor(private readonly socket: net.Socket) {
    super();
    socket.on("data", (chunk) => this.receive(chunk));
    socket.on("close", () => this.shutDown(new Error("The session bus closed the connection.")));
    socket.on("error", (error) => this.shutDown(error));
  }

  static async connect(path = resolveSessionBusPath()): Promise<DbusConnection> {
    if (!path) throw new Error("There is no session bus to connect to.");
    const socket = await new Promise<net.Socket>((resolve, reject) => {
      const candidate = net.createConnection({ path });
      candidate.once("connect", () => resolve(candidate));
      candidate.once("error", reject);
    });
    await authenticate(socket);
    const connection = new DbusConnection(socket);
    const [name] = await connection.call({ ...BUS, member: "Hello" });
    connection.uniqueName = String(name);
    return connection;
  }

  call(call: MethodCall): Promise<DbusValue[]> {
    if (this.closed) return Promise.reject(new Error("The session bus connection is closed."));
    const serial = this.nextSerial();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(serial);
        reject(new Error(`${call.interface}.${call.member} did not answer.`));
      }, CALL_TIMEOUT_MS);
      timer.unref?.();
      this.pending.set(serial, { resolve, reject, timer });
      this.socket.write(
        marshalMessage({ type: MESSAGE_TYPE.methodCall, flags: 0, serial, ...call }),
      );
    });
  }

  /** Asks the bus to pass on matching signals, which arrive as "signal" events. */
  async addMatch(rule: string): Promise<void> {
    await this.call({ ...BUS, member: "AddMatch", signature: "s", body: [rule] });
  }

  async requestName(name: string): Promise<void> {
    await this.call({ ...BUS, member: "RequestName", signature: "su", body: [name, 0] });
  }

  reply(to: DbusMessage, signature: string, body: DbusValue[]): void {
    if (!to.sender || to.flags & NO_REPLY_EXPECTED) return;
    this.socket.write(
      marshalMessage({
        type: MESSAGE_TYPE.methodReturn,
        flags: NO_REPLY_EXPECTED,
        serial: this.nextSerial(),
        replySerial: to.serial,
        destination: to.sender,
        signature,
        body,
      }),
    );
  }

  emitSignal(signal: Omit<MethodCall, "destination">): void {
    this.socket.write(
      marshalMessage({
        type: MESSAGE_TYPE.signal,
        flags: NO_REPLY_EXPECTED,
        serial: this.nextSerial(),
        ...signal,
      }),
    );
  }

  close(): void {
    this.socket.end();
    this.shutDown(new Error("The session bus connection is closed."));
  }

  private nextSerial(): number {
    this.serial = (this.serial % 0xfffffffe) + 1;
    return this.serial;
  }

  private receive(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    for (;;) {
      const read = unmarshalMessage(this.buffer);
      if (!read) return;
      this.buffer = this.buffer.subarray(read.size);
      this.dispatch(read.message);
    }
  }

  private dispatch(message: DbusMessage): void {
    if (message.type === MESSAGE_TYPE.signal) {
      this.emit("signal", message);
      return;
    }
    if (message.type === MESSAGE_TYPE.methodCall) {
      this.emit("call", message);
      return;
    }
    const waiting = message.replySerial ? this.pending.get(message.replySerial) : undefined;
    if (!waiting || !message.replySerial) return;
    this.pending.delete(message.replySerial);
    clearTimeout(waiting.timer);
    if (message.type === MESSAGE_TYPE.error) {
      waiting.reject(
        new Error(`${message.errorName ?? "D-Bus error"}: ${String(message.body[0] ?? "")}`),
      );
    } else {
      waiting.resolve(message.body);
    }
  }

  private shutDown(error: Error): void {
    if (this.closed) return;
    this.closed = true;
    for (const waiting of this.pending.values()) {
      clearTimeout(waiting.timer);
      waiting.reject(error);
    }
    this.pending.clear();
    this.emit("close");
  }
}

/** SASL EXTERNAL: the bus already knows who we are from the socket, so we only name our uid. */
async function authenticate(socket: net.Socket): Promise<void> {
  const uid = String(process.getuid?.() ?? 0);
  const hexUid = Buffer.from(uid, "ascii").toString("hex");
  await new Promise<void>((resolve, reject) => {
    let answer = "";
    const onData = (chunk: Buffer) => {
      answer += chunk.toString("ascii");
      if (!answer.includes("\r\n")) return;
      socket.off("data", onData);
      if (answer.startsWith("OK ")) {
        socket.write("BEGIN\r\n");
        resolve();
      } else {
        reject(new Error(`The session bus refused sign-in: ${answer.trim()}`));
      }
    };
    socket.on("data", onData);
    socket.once("error", reject);
    socket.write(Buffer.from([0]));
    socket.write(`AUTH EXTERNAL ${hexUid}\r\n`);
  });
}
