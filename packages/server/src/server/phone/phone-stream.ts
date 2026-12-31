import type net from "node:net";
import type { Logger } from "pino";
import { z } from "zod";
import { MAX_LINE_BYTES, readLines } from "../linked-devices/lines.js";
import { PhoneError } from "./phone-types.js";

/** More than this waiting for a slow phone, and events that can be sent afresh later are held. */
const HIGH_WATER_BYTES = 256 * 1024;
/** A phone that asks without ever reading the answers is cut off. */
const MAX_WAITING_BYTES = 16 * 1024 * 1024;
const MAX_REQUESTS = 32;

const RequestSchema = z.object({
  id: z.number().int().nonnegative(),
  method: z.string().min(1).max(64),
  params: z.record(z.string(), z.unknown()).default({}),
});

type Outgoing =
  | { id: number; result: object }
  | { id: number; error: { code: string; message: string } }
  | { id?: undefined; event: string; data: object };

export type PhoneAnswer = (method: string, params: Record<string, unknown>) => Promise<object>;

/**
 * One phone's stream: each line it sends is a request with a number, and each gets one answer.
 * What was started goes on when the stream drops, since the phone can't know how far it got.
 */
export class PhoneStream {
  private open = 0;
  private closed = false;
  private readonly closers = new Set<() => void>();
  private readonly drains = new Set<() => void>();

  constructor(
    readonly deviceId: string,
    private readonly socket: net.Socket,
    private readonly logger: Pick<Logger, "warn" | "debug">,
  ) {
    socket.once("close", () => this.end());
    socket.once("end", () => this.end());
    socket.on("drain", () => {
      for (const listener of this.drains) listener();
    });
  }

  get isClosed(): boolean {
    return this.closed;
  }

  /** The phone is behind: what is sent now would only queue up here. */
  get isBehind(): boolean {
    return this.socket.writableLength > HIGH_WATER_BYTES;
  }

  onClose(listener: () => void): void {
    if (this.closed) listener();
    else this.closers.add(listener);
  }

  onCaughtUp(listener: () => void): void {
    this.drains.add(listener);
  }

  event(event: string, data: object): void {
    this.write({ event, data });
  }

  serve(answer: PhoneAnswer): void {
    readLines(this.socket, (line) => void this.take(line, answer));
  }

  close(): void {
    this.socket.destroy();
    this.end();
  }

  private end(): void {
    if (this.closed) return;
    this.closed = true;
    this.socket.destroy();
    for (const listener of this.closers) listener();
    this.closers.clear();
    this.drains.clear();
  }

  private async take(line: string, answer: PhoneAnswer): Promise<void> {
    const request = RequestSchema.safeParse(parseJson(line));
    if (!request.success) {
      // Without a number there is nobody to answer, and what follows can't be trusted either.
      this.close();
      return;
    }
    const { id, method, params } = request.data;
    if (this.open >= MAX_REQUESTS) {
      this.write({ id, error: { code: "failed", message: "Too many requests at once" } });
      return;
    }
    this.open += 1;
    try {
      this.write({ id, result: await answer(method, params) });
    } catch (error) {
      const code = error instanceof PhoneError ? error.code : "failed";
      if (code === "failed") this.logger.warn({ err: error, method }, "A phone's request failed");
      const message = error instanceof Error ? error.message : String(error);
      this.write({ id, error: { code, message: message.slice(0, 1000) } });
    } finally {
      this.open -= 1;
    }
  }

  private write(message: Outgoing): void {
    if (this.closed) return;
    let line = Buffer.from(`${JSON.stringify(message)}\n`);
    if (line.length > MAX_LINE_BYTES) {
      this.logger.warn({ bytes: line.length }, "Something for a phone was too long to send");
      if (message.id === undefined) return;
      const error = { code: "failed", message: "Too long to send" };
      line = Buffer.from(`${JSON.stringify({ id: message.id, error })}\n`);
    }
    if (this.socket.writableLength + line.length > MAX_WAITING_BYTES) {
      this.close();
      return;
    }
    this.socket.write(line);
  }
}

function parseJson(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}
