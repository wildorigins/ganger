import { DaemonClient } from "@ganger/client/internal/daemon-client";
import type { DaemonTransportFactory } from "@ganger/client/internal/daemon-client-transport-types";
import type { VoiceAssistantWebSocketServer } from "./websocket-server.js";
import { createPluginClientId } from "./plugins/plugin-session-identity.js";

const OWN_SESSION_ID = "ganger-daemon";

type SessionHost = Pick<VoiceAssistantWebSocketServer, "attachPluginSocket">;
type SessionSocket = Parameters<SessionHost["attachPluginSocket"]>[1];
type Listener = (...args: unknown[]) => void;

/** The server's end of a session that never leaves this process. */
class LocalSocket {
  readyState = 1;
  bufferedAmount = 0;
  private readonly listeners = new Map<string, Set<{ call: Listener; once: boolean }>>();

  constructor(
    private readonly deliver: (data: string | Uint8Array) => void,
    private readonly closed: () => void,
  ) {}

  send(data: string | Uint8Array | ArrayBuffer): void {
    if (this.readyState !== 1) return;
    this.deliver(data instanceof ArrayBuffer ? new Uint8Array(data) : data);
  }

  close(code?: number, reason?: string): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.emit("close", code, reason);
    this.closed();
  }

  on(event: string, call: Listener): void {
    this.add(event, { call, once: false });
  }

  once(event: string, call: Listener): void {
    this.add(event, { call, once: true });
  }

  emit(event: string, ...args: unknown[]): void {
    const listeners = this.listeners.get(event);
    for (const listener of listeners ?? []) {
      if (listener.once) listeners?.delete(listener);
      listener.call(...args);
    }
  }

  private add(event: string, listener: { call: Listener; once: boolean }): void {
    const listeners = this.listeners.get(event) ?? new Set();
    listeners.add(listener);
    this.listeners.set(event, listeners);
  }
}

function localTransport(host: () => SessionHost | null): DaemonTransportFactory {
  return () => {
    const messages = new Set<(data: unknown, isBinary: boolean) => void>();
    const opens = new Set<() => void>();
    const closes = new Set<(event?: unknown) => void>();
    const errors = new Set<(event: unknown) => void>();
    const listenIn = <T>(set: Set<T>) => {
      return (listener: T) => {
        set.add(listener);
        return () => {
          set.delete(listener);
        };
      };
    };
    // Each side hears the other on a later turn of the loop, as it would over a real socket.
    const later = (run: () => void) => void setImmediate(run);
    const socket = new LocalSocket(
      (data) =>
        later(() => {
          for (const listener of messages) listener(data, typeof data !== "string");
        }),
      () =>
        later(() => {
          for (const listener of closes) listener();
        }),
    );
    const server = host();
    if (!server) throw new Error("The daemon is not ready for sessions");
    void server.attachPluginSocket(OWN_SESSION_ID, socket as unknown as SessionSocket).then(
      () => {
        for (const listener of opens) listener();
        return undefined;
      },
      (error: unknown) => {
        for (const listener of errors) listener(error);
        socket.close();
      },
    );
    return {
      send: (data) =>
        later(() => {
          if (socket.readyState === 1) socket.emit("message", data, typeof data !== "string");
        }),
      close: () => socket.close(),
      onMessage: listenIn(messages),
      onOpen: listenIn(opens),
      onClose: listenIn(closes),
      onError: listenIn(errors),
    };
  };
}

/**
 * The daemon as a client of itself, with the user's authority. What a phone asks for then goes the
 * same way as when the app asks for it, with the same checks, locks and events.
 */
export class OwnClient {
  private client: DaemonClient | null = null;
  private opening: Promise<void> | null = null;

  constructor(
    private readonly host: () => SessionHost | null,
    private readonly appVersion: string,
  ) {}

  async get(): Promise<DaemonClient> {
    if (!this.client) {
      this.client = new DaemonClient({
        url: "ws://ganger-daemon/ws",
        clientId: createPluginClientId(OWN_SESSION_ID),
        appVersion: this.appVersion,
        transportFactory: localTransport(this.host),
      });
      this.opening = this.client.connect();
    }
    await this.opening;
    return this.client;
  }

  async close(): Promise<void> {
    const client = this.client;
    this.client = null;
    this.opening = null;
    await client?.close();
  }
}
