import type net from "node:net";
import type { FakeLink } from "../linked-devices/fake-link.js";
import { readLines } from "../linked-devices/lines.js";
import type { PhoneAlert, PhoneChatEntry, PhoneJob, PhoneSnapshot } from "./phone-types.js";

interface Heard {
  id?: number;
  result?: Record<string, unknown>;
  error?: { code: string; message: string };
  event?: string;
  data?: Record<string, unknown>;
}

export class PhoneRefusal extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** The phone's end of a stream in tests. Like the app, it never asks anything twice by itself. */
export class FakePhone {
  readonly events: Heard[] = [];
  isClosed = false;
  private nextId = 1;
  private readonly waiting = new Map<
    number,
    { resolve: (result: Record<string, unknown>) => void; reject: (error: Error) => void }
  >();

  private constructor(readonly socket: net.Socket) {
    readLines(socket, (line) => this.hear(JSON.parse(line) as Heard));
    socket.once("end", () => socket.destroy());
    socket.once("close", () => {
      this.isClosed = true;
      for (const { reject } of this.waiting.values()) reject(new PhoneRefusal("lost", "lost"));
      this.waiting.clear();
    });
  }

  static async open(link: FakeLink, from = "phone", to = "desk"): Promise<FakePhone> {
    return new FakePhone(await link.openFrom(from, to, { kind: "phone" }));
  }

  ask<T = Record<string, unknown>>(method: string, params: object = {}): Promise<T> {
    const id = this.nextId++;
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.socket.write(`${JSON.stringify({ id, method, params })}\n`);
    }) as Promise<T>;
  }

  /** The error code an ask ends with, or null when it worked. */
  async codeOf(method: string, params: object = {}): Promise<string | null> {
    return this.ask(method, params).then(
      () => null,
      (error: unknown) => (error instanceof PhoneRefusal ? error.code : String(error)),
    );
  }

  named(event: string): Record<string, unknown>[] {
    return this.events.filter((heard) => heard.event === event).map((heard) => heard.data!);
  }

  get snapshot(): PhoneSnapshot | undefined {
    return this.named("snapshot").at(-1) as PhoneSnapshot | undefined;
  }

  job(id: string): PhoneJob | undefined {
    const { snapshot } = this;
    if (!snapshot) return undefined;
    const { needsYou, review, active, upNext, chats } = snapshot;
    return [...needsYou, ...review, ...active, ...upNext, ...chats].find((job) => job.id === id);
  }

  chat(id: string): PhoneChatEntry[] {
    const entries = new Map<string, PhoneChatEntry>();
    for (const chat of this.named("chat")) {
      if (chat.id !== id) continue;
      if (chat.reset) entries.clear();
      for (const entry of chat.entries as PhoneChatEntry[]) entries.set(entry.key, entry);
    }
    return [...entries.values()];
  }

  close(): void {
    this.socket.destroy();
  }

  private hear(heard: Heard): void {
    if (heard.id === undefined) {
      this.events.push(heard);
      return;
    }
    const waiter = this.waiting.get(heard.id);
    this.waiting.delete(heard.id);
    if (heard.error) waiter?.reject(new PhoneRefusal(heard.error.code, heard.error.message));
    else waiter?.resolve(heard.result ?? {});
  }
}

/** The notifications a phone shows, from the packets it was sent. */
export function notificationsOn(link: FakeLink, phone = "phone") {
  const open = new Map<string, PhoneAlert>();
  const shown: string[] = [];
  const show = (alert: PhoneAlert) => {
    if (!open.has(alert.id)) shown.push(alert.id);
    open.set(alert.id, alert);
  };
  for (const { to, packet } of link.packets) {
    if (to !== phone) continue;
    if (packet.type === "wildos.ganger.alert") show(packet.body as unknown as PhoneAlert);
    if (packet.type === "wildos.ganger.alert.clear") open.delete(String(packet.body.id));
    if (packet.type === "wildos.ganger.alerts") {
      const alerts = packet.body.alerts as PhoneAlert[];
      for (const id of open.keys()) if (!alerts.some((alert) => alert.id === id)) open.delete(id);
      for (const alert of alerts) show(alert);
    }
  }
  return { open: [...open.values()], shown };
}
