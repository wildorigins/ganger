import { spawn, type ChildProcess } from "node:child_process";
import { afterAll, beforeAll, expect, it } from "vitest";
import { DbusConnection, resolveSessionBusPath } from "./dbus/connection.js";
import type { DbusMessage } from "./dbus/wire.js";
import { LeavingService } from "./leaving.js";

let daemon: ChildProcess;
let busPath: string;

beforeAll(async () => {
  daemon = spawn("dbus-daemon", ["--session", "--nofork", "--print-address"]);
  const address = await new Promise<string>((resolve, reject) => {
    daemon.once("error", reject);
    daemon.stdout!.once("data", (chunk: Buffer) => resolve(chunk.toString().trim()));
  });
  busPath = resolveSessionBusPath(address)!;
});

afterAll(() => {
  daemon.kill();
});

const connect = () => DbusConnection.connect(busPath);

const beforeLeaving = (menu: DbusConnection, action: string) =>
  menu.call({
    destination: "io.wildos.Ganger",
    path: "/io/wildos/Ganger",
    interface: "io.wildos.Ganger1",
    member: "BeforeLeaving",
    signature: "s",
    body: [action],
  });

it("asks, then does what was asked for, once", async () => {
  const plasma = await connect();
  const asked: string[] = [];
  plasma.on("call", (message: DbusMessage) => {
    asked.push(message.member ?? "");
    plasma.reply(message, "", []);
  });
  await plasma.requestName("org.kde.Shutdown");
  const service = await LeavingService.open(async () => true, connect);
  const menu = await connect();

  expect(await beforeLeaving(menu, "restart")).toEqual([true]);
  await service.finish();
  await service.finish();
  await expect.poll(() => asked).toEqual(["logoutAndReboot"]);

  expect(await beforeLeaving(menu, "shutdown")).toEqual([true]);
  service.cancel();
  await service.finish();
  expect(asked).toEqual(["logoutAndReboot"]);
  for (const connection of [plasma, menu, service]) connection.close();
});

it("does not wait for a shutdown to answer, and sleeps over the system bus", async () => {
  const system = await connect();
  const asked: unknown[] = [];
  system.on("call", (message: DbusMessage) => {
    asked.push([message.member, ...message.body]);
    if (message.member === "Suspend") system.reply(message, "", []);
  });
  await system.requestName("org.kde.Shutdown");
  await system.requestName("org.freedesktop.login1");
  const service = await LeavingService.open(async () => true, connect, connect);
  const menu = await connect();

  await beforeLeaving(menu, "shutdown");
  await service.finish();
  await expect.poll(() => asked).toEqual([["logoutAndShutdown"]]);
  await beforeLeaving(menu, "sleep");
  await service.finish();
  expect(asked).toEqual([["logoutAndShutdown"], ["Suspend", true]]);
  for (const connection of [system, menu, service]) connection.close();
});

it("lets the PC go when there is nothing to ask, or the window does not answer", async () => {
  let answer: () => Promise<boolean> = async () => false;
  const service = await LeavingService.open(() => answer(), connect);
  const menu = await connect();

  expect(await beforeLeaving(menu, "shutdown")).toEqual([false]);
  answer = () => new Promise(() => {});
  const before = Date.now();
  expect(await beforeLeaving(menu, "shutdown")).toEqual([false]);
  expect(Date.now() - before).toBeLessThan(500);
  answer = async () => true;
  expect(await beforeLeaving(menu, "explode")).toEqual([false]);
  menu.close();
  service.close();
});
