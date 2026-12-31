import { DbusConnection, type MethodCall } from "./dbus/connection.js";
import type { DbusMessage } from "./dbus/wire.js";

/**
 * Wild OS asks here before a person shuts down, restarts or sleeps the PC from one of its menus.
 * Answering true means Ganger is asking what to do with unfinished jobs, and does the action
 * itself afterwards. Wild OS goes ahead without us after half a second, so we never say true
 * unless a window has already said the question is on screen.
 */

const SERVICE = {
  name: "io.wildos.Ganger",
  path: "/io/wildos/Ganger",
  interface: "io.wildos.Ganger1",
};
const SYSTEM_BUS_PATH = "/run/dbus/system_bus_socket";
const ANSWER_WITHIN_MS = 350;

const SHUTDOWN = {
  destination: "org.kde.Shutdown",
  path: "/Shutdown",
  interface: "org.kde.Shutdown",
};

const ACTIONS = {
  shutdown: { ...SHUTDOWN, member: "logoutAndShutdown" },
  restart: { ...SHUTDOWN, member: "logoutAndReboot" },
  sleep: {
    destination: "org.freedesktop.login1",
    path: "/org/freedesktop/login1",
    interface: "org.freedesktop.login1.Manager",
    member: "Suspend",
    signature: "b",
    body: [true],
  },
} satisfies Record<string, MethodCall>;

export type LeaveAction = keyof typeof ACTIONS;

export function isLeaveAction(value: unknown): value is LeaveAction {
  return typeof value === "string" && Object.hasOwn(ACTIONS, value);
}

export class LeavingService {
  /** What the open question is about. Nothing else can be finished. */
  private asking: LeaveAction | null = null;

  private constructor(
    private readonly connection: DbusConnection,
    private readonly ask: (action: LeaveAction) => Promise<boolean>,
    private readonly connectSystem: () => Promise<DbusConnection>,
  ) {
    connection.on("call", (message: DbusMessage) => void this.answer(message));
  }

  static async open(
    ask: (action: LeaveAction) => Promise<boolean>,
    connect = () => DbusConnection.connect(),
    connectSystem = () => DbusConnection.connect(SYSTEM_BUS_PATH),
  ): Promise<LeavingService> {
    const connection = await connect();
    const service = new LeavingService(connection, ask, connectSystem);
    await connection.requestName(SERVICE.name);
    return service;
  }

  async finish(): Promise<void> {
    const action = this.asking;
    this.asking = null;
    if (!action) return;
    if (action !== "sleep") {
      // Answers only once every app has closed, this one included, so nobody waits for it.
      this.connection.call(ACTIONS[action]).catch(() => undefined);
      return;
    }
    const system = await this.connectSystem();
    await system.call(ACTIONS.sleep).finally(() => system.close());
  }

  cancel(): void {
    this.asking = null;
  }

  close(): void {
    this.connection.close();
  }

  private async answer(message: DbusMessage): Promise<void> {
    if (message.interface !== SERVICE.interface || message.member !== "BeforeLeaving") return;
    const [action] = message.body;
    const isAsking = isLeaveAction(action) && (await this.isAskedInTime(action));
    this.asking = isAsking ? action : null;
    this.connection.reply(message, "b", [isAsking]);
  }

  private async isAskedInTime(action: LeaveAction): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    const tooLate = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), ANSWER_WITHIN_MS);
    });
    const isAsking = await Promise.race([this.ask(action).catch(() => false), tooLate]);
    clearTimeout(timer);
    return isAsking;
  }
}
