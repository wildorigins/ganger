import { mkdir, mkdtemp, rm } from "node:fs/promises";
import net from "node:net";
import path from "node:path";

const RETRY_MS = 1000;

/** What the forwarder in the sandbox says first on a connection: see SANDBOX_ENTRY_SOURCE. */
const LISTENING = "L";
const DATA = "D";

export interface ServicePort {
  port: number;
  /** Mounted read-only in the service's sandbox, and in no other. */
  directory: string;
  socket: string;
  close(): void;
}

/**
 * The way in to a service in the sandbox: its port on this PC's 127.0.0.1, and nothing else.
 *
 * Only this side listens and only the sandbox dials, so a service cannot point the port at
 * anything but itself. The forwarder inside holds one connection open for as long as the service
 * listens, and the port here is open for exactly that long: a port that accepted earlier would
 * look healthy before the service is up. Each byte sent back on that connection asks the
 * forwarder for one connection to the service.
 */
export async function openServicePort(input: {
  gangerHome: string;
  port: number;
}): Promise<ServicePort> {
  const { port } = input;
  await assertPortIsFree(port);
  const parent = path.join(input.gangerHome, "ports");
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const directory = await mkdtemp(path.join(parent, `${port}-`));
  const socket = path.join(directory, "s");

  const waiting: net.Socket[] = [];
  const open = new Set<net.Socket>();
  let control: net.Socket | null = null;
  let retry: NodeJS.Timeout | null = null;

  const track = (connection: net.Socket) => {
    open.add(connection);
    connection.on("error", () => connection.destroy());
    connection.once("close", () => open.delete(connection));
  };

  const front = net.createServer({ allowHalfOpen: true, pauseOnConnect: true }, (client) => {
    if (!control) {
      client.destroy();
      return;
    }
    track(client);
    waiting.push(client);
    control.write("1");
  });
  front.on("error", () => {
    // Another program took the port in the moment before the service was up.
    retry = setTimeout(listen, RETRY_MS);
  });
  function listen(): void {
    retry = null;
    if (control && !front.listening) front.listen(port, "127.0.0.1");
  }
  function stopListening(): void {
    control = null;
    if (retry) clearTimeout(retry);
    retry = null;
    if (front.listening) front.close();
    for (const client of waiting.splice(0)) client.destroy();
  }

  const back = net.createServer({ allowHalfOpen: true }, (connection) => {
    track(connection);
    connection.once("data", (chunk) => {
      const kind = chunk.toString("latin1", 0, 1);
      if (kind === LISTENING && !control) {
        control = connection;
        connection.once("end", () => connection.destroy());
        connection.once("close", stopListening);
        connection.resume();
        listen();
        return;
      }
      const client = kind === DATA ? waiting.shift() : undefined;
      if (!client || client.destroyed) {
        connection.destroy();
        return;
      }
      connection.pause();
      if (chunk.length > 1) connection.unshift(chunk.subarray(1));
      join(client, connection);
    });
  });
  await new Promise<void>((resolve, reject) => {
    back.once("error", reject);
    back.listen(socket, () => {
      back.off("error", reject);
      resolve();
    });
  }).catch(async (error: unknown) => {
    await rm(directory, { recursive: true, force: true });
    throw error;
  });

  return {
    port,
    directory,
    socket,
    close() {
      stopListening();
      back.close();
      for (const connection of open) connection.destroy();
      void rm(directory, { recursive: true, force: true }).catch(() => undefined);
    },
  };
}

/** Joins two connections. Each side may finish before the other. */
function join(one: net.Socket, other: net.Socket): void {
  for (const [from, to] of [
    [one, other],
    [other, one],
  ] as const) {
    from.once("close", () => {
      if (!from.readableEnded) to.destroy();
    });
    from.pipe(to);
  }
}

function assertPortIsFree(port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", (error: NodeJS.ErrnoException) =>
      reject(
        error.code === "EADDRINUSE"
          ? new Error(`Port ${port} is already in use on this PC`)
          : error,
      ),
    );
    probe.listen(port, "127.0.0.1", () => probe.close(() => resolve()));
  });
}
