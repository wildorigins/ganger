import http from "node:http";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createHostClient } from "@ganger/client/node";
import { createGangerApi } from "@ganger/client";
import { createTestGangerDaemon, type TestGangerDaemon } from "../test-utils/ganger-daemon.js";
import { FakeLink } from "./fake-link.js";

let desk: TestGangerDaemon;
let lap: TestGangerDaemon;
let link: FakeLink;
const cleanup: Array<() => Promise<unknown>> = [];

beforeEach(async () => {
  [desk, lap] = await Promise.all([
    createTestGangerDaemon({ listen: "0.0.0.0" }),
    // A password of its own does not keep a linked PC out: the pairing is what lets it in.
    createTestGangerDaemon({
      listen: "0.0.0.0",
      auth: { password: "$2b$04$abcdefghijklmnopqrstuuJx1" },
    }),
  ]);
  link = new FakeLink([
    { id: "desk", name: "studio-pc", type: "desktop", gangerHome: desk.gangerHome },
    { id: "lap", name: "laptop", type: "laptop", gangerHome: lap.gangerHome },
    { id: "phone", name: "Pixel", type: "phone", gangerHome: undefined },
  ]);
  await link.start();
});

afterEach(async () => {
  for (const close of cleanup.splice(0).toReversed()) await close();
  link.stop();
  await Promise.all([desk.close(), lap.close()]);
});

async function api(instance: TestGangerDaemon) {
  const client = createHostClient(`127.0.0.1:${instance.port}`, {
    clientId: crypto.randomUUID(),
    reconnect: { enabled: false },
  });
  await client.connect();
  const ganger = createGangerApi(client);
  cleanup.push(async () => {
    await ganger.dispose();
    await client.close();
  });
  return ganger;
}

test("a PC linked in Wild OS becomes a connected host by itself, and comes back after the link does", async () => {
  const ganger = await api(desk);
  const status = async () => (await ganger.hosts.list()).hosts.map((host) => host.status);
  await vi.waitFor(async () => expect(await status()).toEqual(["online"]), { timeout: 10_000 });
  const [host] = (await ganger.hosts.list()).hosts;
  expect(host).toMatchObject({
    label: "laptop",
    serverId: lap.daemon.getServerId(),
    source: { id: "wildos-link", key: "lap" },
    targetDescription: "linked in Wild OS",
  });

  link.setConnected(false);
  await vi.waitFor(async () => expect(await status()).not.toEqual(["online"]));
  link.setConnected(true);
  await vi.waitFor(async () => expect(await status()).toEqual(["online"]), { timeout: 5_000 });
});

test("a linked PC gets Ganger's session and none of the pages this PC serves itself", async () => {
  await vi.waitFor(() => link.openFrom("desk", "lap", { kind: "host" }));
  const socket = await link.openFrom("desk", "lap", { kind: "host" });
  const status = await new Promise<number | undefined>((resolve, reject) => {
    const request = http.request(
      { path: "/api/files/download?token=x", createConnection: () => socket },
      (response) => {
        response.resume();
        resolve(response.statusCode);
      },
    );
    request.once("error", reject);
    request.end();
  });
  expect(status).toBe(403);
});

test("turning off access for other devices keeps the phone and the other PC out at once", async () => {
  const ganger = await api(desk);
  const status = async () => (await ganger.hosts.list()).hosts.map((host) => host.status);
  await vi.waitFor(async () => expect(await status()).toEqual(["online"]), { timeout: 10_000 });
  const client = createHostClient(`127.0.0.1:${desk.port}`, {
    clientId: crypto.randomUUID(),
    reconnect: { enabled: true },
  });
  await client.connect();
  cleanup.push(() => client.close());

  await client.setDeviceAccess({ mode: "this_pc" });
  const phone = await link.openFrom("phone", "desk", { kind: "phone" });
  const said: Buffer[] = [];
  for await (const part of phone) said.push(part as Buffer);
  expect(JSON.parse(Buffer.concat(said).toString("utf8"))).toEqual({ event: "off", data: {} });
  await vi.waitFor(async () => expect(await status()).not.toContain("online"), { timeout: 10_000 });

  await client.setDeviceAccess({ mode: "home_network" });
  const again = await link.openFrom("phone", "desk", { kind: "phone" });
  const first = await new Promise<Buffer>((resolve) => again.once("data", resolve));
  expect(first.toString("utf8")).toContain('"event":"hello"');
  again.destroy();
});
