import http from "node:http";
import type { Duplex } from "node:stream";
import type { Logger } from "pino";
import { CHUNK_BYTES } from "./chunks.js";

const MAX_JSON_BYTES = 32 * 1024 * 1024;
const PREFIX = "/share/";

/** A refusal in words for the user, as opposed to a link that dropped. */
export class PeerRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PeerRefusedError";
  }
}

export class PeerLostError extends Error {
  readonly staleStream: boolean;

  constructor(options: { cause?: unknown; staleStream?: boolean } = {}) {
    super("The link to the other PC dropped.", { cause: options.cause });
    this.name = "PeerLostError";
    this.staleStream = options.staleStream ?? false;
  }
}

export type PeerHandler = (deviceId: string, body: unknown) => Promise<unknown>;

/**
 * Requests between two linked PCs, on a stream of their own. They are no part of Ganger's session
 * protocol, so an agent has no way to send one.
 */
export class PeerChannel {
  private readonly from = new WeakMap<object, string>();
  private readonly handlers = new Map<string, PeerHandler>();
  private readonly agents = new Map<string, http.Agent>();
  private readonly server: http.Server;

  constructor(
    private readonly open: (deviceId: string) => Promise<Duplex>,
    private readonly logger: Pick<Logger, "warn">,
  ) {
    this.server = http.createServer((request, response) => void this.answer(request, response));
    this.server.keepAliveTimeout = 60_000;
    // Building a large project's folder on the other PC can take minutes.
    this.server.requestTimeout = 0;
  }

  accept(deviceId: string, socket: Duplex): void {
    this.from.set(socket, deviceId);
    this.server.emit("connection", socket);
  }

  /** Pieces of files arrive as raw bytes under `name/<which>`; everything else is JSON. */
  handle(name: string, handler: PeerHandler): void {
    this.handlers.set(name, handler);
  }

  async call<T>(deviceId: string, name: string, body: unknown): Promise<T> {
    const raw = Buffer.isBuffer(body);
    const data = raw ? body : Buffer.from(JSON.stringify(body ?? {}));
    const { status, text } = await this.request(deviceId, name, data, raw);
    const reply = JSON.parse(text) as { result?: T; error?: string };
    if (status !== 200) throw new PeerRefusedError(reply.error ?? "The other PC refused.");
    return reply.result as T;
  }

  close(): void {
    for (const agent of this.agents.values()) agent.destroy();
    this.agents.clear();
    this.server.closeAllConnections();
  }

  private agentFor(deviceId: string): http.Agent {
    const known = this.agents.get(deviceId);
    if (known) return known;
    const agent = new http.Agent({ keepAlive: true, maxSockets: 3 });
    const open = this.open;
    agent.createConnection = (_options, callback) => {
      void connect(open(deviceId), callback!);
      return undefined;
    };
    this.agents.set(deviceId, agent);
    return agent;
  }

  private async request(
    deviceId: string,
    name: string,
    data: Buffer,
    raw: boolean,
  ): Promise<{ status: number; text: string }> {
    try {
      return await this.requestOnce(deviceId, name, data, raw);
    } catch (error) {
      // A stream kept from before the link dropped fails on its first use; a new one may not.
      if (!(error instanceof PeerLostError) || !error.staleStream) throw error;
      return this.requestOnce(deviceId, name, data, raw);
    }
  }

  private requestOnce(
    deviceId: string,
    name: string,
    data: Buffer,
    raw: boolean,
  ): Promise<{ status: number; text: string }> {
    return new Promise((resolve, reject) => {
      const lost = (cause: unknown, staleStream = false) =>
        reject(new PeerLostError({ cause, staleStream }));
      const request = http.request(
        {
          method: "POST",
          host: "ganger",
          path: PREFIX + name,
          agent: this.agentFor(deviceId),
          headers: {
            "content-length": data.length,
            "content-type": raw ? "application/octet-stream" : "application/json",
          },
        },
        (response) => {
          readBody(response, MAX_JSON_BYTES).then(
            (body) => resolve({ status: response.statusCode ?? 0, text: body.toString("utf8") }),
            (error: unknown) => lost(error),
          );
        },
      );
      request.on("error", (error) => lost(error, request.reusedSocket));
      request.end(data);
    });
  }

  private async answer(
    request: http.IncomingMessage,
    response: http.ServerResponse,
  ): Promise<void> {
    response.on("error", () => undefined);
    const deviceId = this.from.get(request.socket);
    const name = request.url?.startsWith(PREFIX) ? request.url.slice(PREFIX.length) : "";
    const slash = name.indexOf("/");
    const method = slash === -1 ? name : name.slice(0, slash);
    const detail = slash === -1 ? null : name.slice(slash + 1);
    const handler = this.handlers.get(method);
    const reply = (status: number, body: unknown) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    };
    if (!deviceId || !handler) {
      request.resume();
      reply(404, { error: "Update Ganger on the other PC to use this." });
      return;
    }
    try {
      const body = await readBody(request, detail ? CHUNK_BYTES : MAX_JSON_BYTES);
      const input = detail ? { name: detail, data: body } : JSON.parse(body.toString("utf8"));
      reply(200, { result: (await handler(deviceId, input)) ?? null });
    } catch (error) {
      this.logger.warn({ err: error, method }, "A linked PC's request failed");
      if (!response.headersSent) {
        reply(500, { error: error instanceof Error ? error.message : String(error) });
      }
    }
  }
}

type Connected = (error: Error | null, socket: Duplex) => void;

async function connect(opening: Promise<Duplex>, done: Connected): Promise<void> {
  const [result] = await Promise.allSettled([opening]);
  if (result.status === "fulfilled") done(null, result.value);
  else done(result.reason as Error, undefined as never);
}

async function readBody(stream: http.IncomingMessage, limit: number): Promise<Buffer> {
  const pieces: Buffer[] = [];
  let length = 0;
  for await (const piece of stream as AsyncIterable<Buffer>) {
    length += piece.length;
    if (length > limit) throw new Error("Too much data in one request.");
    pieces.push(piece);
  }
  return Buffer.concat(pieces, length);
}
