import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbusConnection, resolveSessionBusPath } from "./connection.js";
import {
  buildNotifyBody,
  FreedesktopNotifications,
  type FreedesktopNotification,
} from "./freedesktop-notifications.js";
import { marshalBody, marshalMessage, splitSignature, unmarshalMessage } from "./wire.js";
import type { DbusMessage, DbusValue } from "./wire.js";

const notification: FreedesktopNotification = {
  appName: "Ganger",
  title: "Move to Node 22 needs you",
  body: "Two tests use an API that Node 22 removed.",
  icon: "wildos-ganger",
  desktopEntry: "ganger",
  buttons: [
    { id: "answer:0", label: "Rewrite them" },
    { id: "answer:1", label: "Keep Node 20" },
  ],
  reply: { placeholder: "Or type a reply", submitLabel: "Send" },
  silent: true,
  urgency: "normal",
};

describe("D-Bus wire format", () => {
  it("splits signatures into complete types", () => {
    expect(splitSignature("susssasa{sv}i")).toEqual(["s", "u", "s", "s", "s", "as", "a{sv}", "i"]);
    expect(splitSignature("a(yv)")).toEqual(["a(yv)"]);
  });

  it("reads back what it writes, the Notify call included", () => {
    const body = buildNotifyBody(notification, { inlineReply: true });
    const buffer = marshalMessage({
      type: 1,
      flags: 0,
      serial: 7,
      destination: "org.freedesktop.Notifications",
      path: "/org/freedesktop/Notifications",
      interface: "org.freedesktop.Notifications",
      member: "Notify",
      signature: "susssasa{sv}i",
      body,
    });
    const read = unmarshalMessage(buffer);
    expect(read?.size).toBe(buffer.length);
    expect(read?.message).toMatchObject({ serial: 7, member: "Notify" });
    expect(read?.message.body).toEqual(body);
  });

  it("waits for the rest of a message that has not all arrived", () => {
    const buffer = marshalMessage({
      type: 4,
      flags: 1,
      serial: 3,
      path: "/org/freedesktop/Notifications",
      interface: "org.freedesktop.Notifications",
      member: "ActionInvoked",
      signature: "us",
      body: [12, "approve"],
    });
    expect(unmarshalMessage(buffer.subarray(0, buffer.length - 1))).toBeNull();
  });

  it("pads array elements to their own alignment", () => {
    // An array of structs starts on an 8-byte boundary even when the length ends on a 4-byte
    // one, and the padding does not count towards the array's length.
    expect([...marshalBody("a(ys)", [[[1, "x"]]])]).toEqual([
      10, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 120, 0,
    ]);
  });
});

describe("the notification body", () => {
  it("offers the buttons, a click and Plasma's reply field", () => {
    const [, , , , , actions, hints] = buildNotifyBody(notification, { inlineReply: true }) as [
      string,
      number,
      string,
      string,
      string,
      string[],
      Array<[string, { value: DbusValue }]>,
    ];
    expect(actions).toEqual([
      "default",
      "",
      "answer:0",
      "Rewrite them",
      "answer:1",
      "Keep Node 20",
      "inline-reply",
      "Send",
    ]);
    expect(Object.fromEntries(hints.map(([key, value]) => [key, value.value]))).toMatchObject({
      "desktop-entry": "ganger",
      "suppress-sound": true,
      "x-kde-reply-placeholder-text": "Or type a reply",
    });
  });

  it("leaves the reply field out where the server has none", () => {
    const [, , , , , actions] = buildNotifyBody(notification, { inlineReply: false });
    expect(actions).not.toContain("inline-reply");
  });
});

describe("resolveSessionBusPath", () => {
  it("reads a path, an abstract socket, or falls back to the user bus", () => {
    expect(resolveSessionBusPath("unix:path=/run/user/1000/bus", 1000)).toBe("/run/user/1000/bus");
    expect(resolveSessionBusPath("unix:abstract=/tmp/dbus-x,guid=1", 1000)).toBe("\0/tmp/dbus-x");
    expect(resolveSessionBusPath(undefined, 1000)).toBe("/run/user/1000/bus");
  });
});

const hasDbusDaemon = spawnSync("sh", ["-c", "command -v dbus-daemon"]).status === 0;

describe.runIf(process.platform === "linux" && hasDbusDaemon)("on a real session bus", () => {
  let daemon: ChildProcess;
  let address = "";
  let server: DbusConnection;
  const shown: DbusValue[][] = [];

  beforeAll(async () => {
    daemon = spawn("dbus-daemon", ["--session", "--nofork", "--print-address=1"]);
    address = await new Promise<string>((resolve) => {
      daemon.stdout?.once("data", (chunk: Buffer) => resolve(chunk.toString().trim()));
    });
    // A stand-in notification server, in the shape Plasma answers.
    server = await DbusConnection.connect(resolveSessionBusPath(address));
    server.on("call", (message: DbusMessage) => {
      if (message.member === "GetCapabilities") {
        server.reply(message, "as", [["actions", "body", "inline-reply"]]);
      } else if (message.member === "Notify") {
        shown.push(message.body);
        server.reply(message, "u", [41]);
      }
    });
    await server.requestName("org.freedesktop.Notifications");
  });

  afterAll(() => {
    server?.close();
    daemon?.kill();
  });

  it("shows a notification and hears its buttons and its reply", async () => {
    const client = await FreedesktopNotifications.open(() =>
      DbusConnection.connect(resolveSessionBusPath(address)),
    );
    expect(client?.supportsInlineReply).toBe(true);
    const id = await client!.show(notification);
    expect(id).toBe(41);
    expect(shown[0]?.[3]).toBe("Move to Node 22 needs you");

    const action = new Promise<[number, string]>((resolve) =>
      client!.once("action", (...args) => resolve(args)),
    );
    const reply = new Promise<[number, string]>((resolve) =>
      client!.once("reply", (...args) => resolve(args)),
    );
    const signal = {
      path: "/org/freedesktop/Notifications",
      interface: "org.freedesktop.Notifications",
    };
    server.emitSignal({
      ...signal,
      member: "ActionInvoked",
      signature: "us",
      body: [41, "answer:1"],
    });
    server.emitSignal({
      ...signal,
      member: "NotificationReplied",
      signature: "us",
      body: [41, "Keep it"],
    });
    expect(await action).toEqual([41, "answer:1"]);
    expect(await reply).toEqual([41, "Keep it"]);
    client!.dispose();
  });

  it("answers null when nothing serves notifications", async () => {
    const lonely = spawn("dbus-daemon", ["--session", "--nofork", "--print-address=1"]);
    const lonelyAddress = await new Promise<string>((resolve) => {
      lonely.stdout?.once("data", (chunk: Buffer) => resolve(chunk.toString().trim()));
    });
    expect(
      await FreedesktopNotifications.open(() =>
        DbusConnection.connect(resolveSessionBusPath(lonelyAddress)),
      ),
    ).toBeNull();
    lonely.kill();
  });
});
