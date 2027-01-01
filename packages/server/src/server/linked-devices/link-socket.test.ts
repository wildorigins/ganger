import { mkdtemp, stat } from "node:fs/promises";
import type net from "node:net";
import os from "node:os";
import path from "node:path";
import pino from "pino";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { FakeLink } from "./fake-link.js";
import { LinkSocket } from "./link-socket.js";

const logger = pino({ level: "silent" });

async function readAll(socket: net.Socket): Promise<string> {
  const parts: Buffer[] = [];
  for await (const part of socket) parts.push(part as Buffer);
  return Buffer.concat(parts).toString("utf8");
}

describe("LinkSocket", () => {
  let desk: LinkSocket;
  let lap: LinkSocket;
  let link: FakeLink;

  beforeEach(async () => {
    const deskHome = await mkdtemp(path.join(os.tmpdir(), "ganger-link-a-"));
    const lapHome = await mkdtemp(path.join(os.tmpdir(), "ganger-link-b-"));
    desk = new LinkSocket(deskHome, logger);
    lap = new LinkSocket(lapHome, logger);
    await Promise.all([desk.start(), lap.start()]);
    link = new FakeLink([
      { id: "desk", name: "studio-pc", type: "desktop", gangerHome: deskHome },
      { id: "lap", name: "laptop", type: "laptop", gangerHome: lapHome },
      { id: "phone", name: "Pixel", type: "phone" },
    ]);
    await link.start();
    await vi.waitFor(() => expect(desk.list()).toHaveLength(2));
    await vi.waitFor(() => expect(lap.list()).toHaveLength(2));
  });

  afterEach(async () => {
    link.stop();
    await Promise.all([desk.stop(), lap.stop()]);
  });

  test("only this user can open the socket, and it names this PC", async () => {
    expect((await stat(desk.path)).mode & 0o777).toBe(0o600);
    expect(desk.thisDevice).toEqual({ id: "desk", name: "studio-pc", type: "desktop" });
    expect(desk.device("lap")).toMatchObject({ name: "laptop", usable: true });
  });

  test("open to this PC only, a phone is told so and a PC is out until it opens again", async () => {
    desk.handle("phone", ({ socket }) => socket.write("hello\n"));
    const before = await link.openFrom("phone", "desk", { kind: "phone" });
    await new Promise((resolve) => before.once("data", resolve));
    const ended = new Promise((resolve) => before.once("end", resolve));
    desk.setOpenToOthers(false);
    await ended;
    expect(desk.device("lap")).toMatchObject({ ganger: false, usable: false });
    expect(desk.device("phone")).toMatchObject({ ganger: false, usable: false });
    const refused = await link.openFrom("phone", "desk", { kind: "phone" });
    expect(await readAll(refused)).toBe('{"event":"off","data":{}}\n');
    await expect(desk.open("lap", { kind: "host" })).rejects.toThrow("switched off");

    desk.setOpenToOthers(true);
    expect(desk.device("lap")).toMatchObject({ ganger: true, usable: true });
    expect(desk.device("phone")).toMatchObject({ usable: true });
  });

  test("with linked PCs off a PC is out, and a phone still gets in", async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), "ganger-link-c-"));
    const alone = new LinkSocket(home, logger, false);
    await alone.start();
    const other = new FakeLink([
      { id: "alone", name: "studio-pc", type: "desktop", gangerHome: home },
      { id: "lap", name: "laptop", type: "laptop" },
      { id: "phone", name: "Pixel", type: "phone" },
    ]);
    await other.start();
    await vi.waitFor(() => expect(alone.list()).toHaveLength(2));
    for (const kind of ["host", "share", "phone"] as const) {
      alone.handle(kind, ({ socket }) => socket.end(kind));
    }
    expect(alone.device("lap")).toMatchObject({ ganger: false, usable: false });
    await expect(alone.open("lap", { kind: "host" })).rejects.toMatchObject({ code: "off" });
    expect(await readAll(await other.openFrom("lap", "alone", { kind: "host" }))).toBe("");
    expect(await readAll(await other.openFrom("lap", "alone", { kind: "share" }))).toBe("");
    expect(await readAll(await other.openFrom("phone", "alone", { kind: "phone" }))).toBe("phone");
    other.stop();
    await alone.stop();
  });

  test("carries bytes both ways, including those sent right behind the first line", async () => {
    lap.handle("host", ({ deviceId, first, socket }) => {
      expect([deviceId, first.kind]).toEqual(["desk", "host"]);
      socket.pipe(socket);
    });
    const socket = await desk.open("lap", { kind: "host" });
    const sent = "line one\nline two\n".repeat(20_000);
    socket.end(sent);
    expect(await readAll(socket)).toBe(sent);
  });

  test("a stream nobody answers is closed", async () => {
    const socket = await link.openFrom("phone", "desk", { kind: "phone" });
    expect(await readAll(socket)).toBe("");
  });

  test("a dropped link ends open streams and refuses new ones", async () => {
    lap.handle("host", ({ socket }) => socket.resume());
    const socket = await desk.open("lap", { kind: "host" });
    const closed = new Promise((resolve) => socket.once("close", resolve));
    link.setConnected(false);
    await closed;
    await vi.waitFor(() => expect(desk.device("lap")?.usable).toBe(false));
    await expect(desk.open("lap", { kind: "host" })).rejects.toMatchObject({ code: "offline" });
    expect(desk.send("lap", { type: "wildos.ganger.alert", body: {} })).toBe(false);
  });

  test("packets reach the other PC over the open session", async () => {
    const heard = vi.fn();
    lap.onPacket(heard);
    expect(desk.send("lap", { type: "wildos.ganger.alert", body: { id: "a" } })).toBe(true);
    await vi.waitFor(() =>
      expect(heard).toHaveBeenCalledWith("desk", {
        type: "wildos.ganger.alert",
        body: { id: "a" },
      }),
    );
  });

  test("everything goes out of reach when Wild OS Link stops", async () => {
    link.stop();
    await vi.waitFor(() => expect(desk.device("lap")?.connected).toBe(false));
    expect(desk.list().map((device) => device.name)).toEqual(["laptop", "Pixel"]);
  });
});
