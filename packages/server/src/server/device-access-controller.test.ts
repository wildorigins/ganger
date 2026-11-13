import { createServer, request, type Server } from "node:http";
import net from "node:net";
import os from "node:os";
import { afterEach, describe, expect, test } from "vitest";

import { DaemonListener } from "./daemon-listener.js";
import { DeviceAccessController, LISTEN_OVERRIDDEN_MESSAGE } from "./device-access-controller.js";

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});

function startHttp(): { server: Server; listener: DaemonListener } {
  const server = createServer((req, res) => {
    res.setHeader("connection", "close");
    res.end(`hello from ${req.socket.localAddress}`);
  });
  const listener = new DaemonListener(server);
  cleanups.push(async () => {
    await listener.close();
    server.closeAllConnections();
  });
  return { server, listener };
}

function get(host: string, port: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = request({ host, port, path: "/", agent: false }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => resolve(body));
    });
    req.on("error", reject);
    req.end();
  });
}

function connect(host: string, port: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port }, () => resolve(socket));
    socket.once("error", reject);
  });
}

/** This PC's first non-loopback IPv4 address, standing in for a VPN address. */
function otherLocalAddress(): string | null {
  for (const infos of Object.values(os.networkInterfaces())) {
    for (const info of infos ?? []) {
      if (info.family === "IPv4" && !info.internal) return info.address;
    }
  }
  return null;
}

function controllerFor(listener: DaemonListener, options: { listenOverridden?: boolean } = {}) {
  const saved: string[] = [];
  const controller = new DeviceAccessController({
    listener,
    persistListen: async (listen) => {
      saved.push(listen);
    },
    listenOverridden: options.listenOverridden ?? false,
    findVpnAddresses: () => [],
  });
  return { controller, saved };
}

describe("DaemonListener", () => {
  test("serves HTTP and keeps open connections when the address changes", async () => {
    const { listener } = startHttp();
    const bound = await listener.listen({ type: "tcp", host: "127.0.0.1", port: 0 });
    if (bound.type !== "tcp") throw new Error("expected tcp");
    expect(await get("127.0.0.1", bound.port)).toBe("hello from 127.0.0.1");

    const held = await connect("127.0.0.1", bound.port);
    await listener.rebind({ type: "tcp", host: "0.0.0.0", port: bound.port });
    expect(held.destroyed).toBe(false);
    expect(await get("127.0.0.1", bound.port)).toBe("hello from 127.0.0.1");
    held.destroy();
  });

  test("restores the old address when the new one cannot be used", async () => {
    const { listener } = startHttp();
    const bound = await listener.listen({ type: "tcp", host: "127.0.0.1", port: 0 });
    if (bound.type !== "tcp") throw new Error("expected tcp");

    await expect(
      listener.rebind({ type: "tcp", host: "192.0.2.123", port: bound.port }),
    ).rejects.toMatchObject({ code: "EADDRNOTAVAIL" });
    expect(listener.target).toEqual(bound);
    expect(await get("127.0.0.1", bound.port)).toBe("hello from 127.0.0.1");
  });

  test.skipIf(otherLocalAddress() === null)(
    "on one specific address, this PC still connects over loopback",
    async () => {
      const address = otherLocalAddress()!;
      const { listener } = startHttp();
      const bound = await listener.listen({ type: "tcp", host: address, port: 0 });
      if (bound.type !== "tcp") throw new Error("expected tcp");
      expect(listener.localTarget).toEqual({ type: "tcp", host: "127.0.0.1", port: bound.port });
      expect(await get(address, bound.port)).toBe(`hello from ${address}`);
      expect(await get("127.0.0.1", bound.port)).toBe("hello from 127.0.0.1");
    },
  );

  test.skipIf(otherLocalAddress() === null)(
    "turning access off closes connections from other addresses",
    async () => {
      const address = otherLocalAddress()!;
      const { listener } = startHttp();
      const bound = await listener.listen({ type: "tcp", host: "0.0.0.0", port: 0 });
      if (bound.type !== "tcp") throw new Error("expected tcp");
      const local = await connect("127.0.0.1", bound.port);
      const viaNetwork = await connect(address, bound.port);
      const closed = new Promise<void>((resolve) => viaNetwork.once("close", () => resolve()));

      await listener.rebind({ type: "tcp", host: "127.0.0.1", port: bound.port });
      await closed;
      expect(local.destroyed).toBe(false);
      local.destroy();
    },
  );
});

describe("DeviceAccessController", () => {
  test("opens to the home network on the same port and saves it", async () => {
    const { listener } = startHttp();
    const bound = await listener.listen({ type: "tcp", host: "127.0.0.1", port: 0 });
    if (bound.type !== "tcp") throw new Error("expected tcp");
    const { controller, saved } = controllerFor(listener);

    expect(controller.getState()).toMatchObject({
      mode: "this_pc",
      listen: `127.0.0.1:${bound.port}`,
      endpoints: [],
      locked: null,
    });

    const state = await controller.set({ mode: "home_network" });
    expect(state).toMatchObject({ mode: "home_network", listen: `0.0.0.0:${bound.port}` });
    expect(saved).toEqual([`0.0.0.0:${bound.port}`]);
    expect(await get("127.0.0.1", bound.port)).toBe("hello from 127.0.0.1");

    await controller.set({ mode: "this_pc" });
    expect(saved).toEqual([`0.0.0.0:${bound.port}`, `127.0.0.1:${bound.port}`]);
    expect(controller.getState().mode).toBe("this_pc");
  });

  test("saves nothing when the VPN address is not on this PC", async () => {
    const { listener } = startHttp();
    const bound = await listener.listen({ type: "tcp", host: "127.0.0.1", port: 0 });
    if (bound.type !== "tcp") throw new Error("expected tcp");
    const { controller, saved } = controllerFor(listener);

    await expect(controller.set({ mode: "vpn", vpnAddress: "192.0.2.123" })).rejects.toThrow(
      "This PC has no address 192.0.2.123",
    );
    await expect(controller.set({ mode: "vpn", vpnAddress: "not-an-ip" })).rejects.toThrow();
    expect(saved).toEqual([]);
    expect(controller.getState().mode).toBe("this_pc");
  });

  test("puts the old address back when saving fails", async () => {
    const { listener } = startHttp();
    const bound = await listener.listen({ type: "tcp", host: "127.0.0.1", port: 0 });
    if (bound.type !== "tcp") throw new Error("expected tcp");
    const controller = new DeviceAccessController({
      listener,
      persistListen: async () => {
        throw new Error("disk full");
      },
      listenOverridden: false,
      findVpnAddresses: () => [],
    });

    await expect(controller.set({ mode: "home_network" })).rejects.toThrow("disk full");
    expect(controller.getState().listen).toBe(`127.0.0.1:${bound.port}`);
  });

  test("refuses when a launch flag fixes the address", async () => {
    const { listener } = startHttp();
    await listener.listen({ type: "tcp", host: "127.0.0.1", port: 0 });
    const { controller, saved } = controllerFor(listener, { listenOverridden: true });

    expect(controller.getState().locked).toBe(LISTEN_OVERRIDDEN_MESSAGE);
    await expect(controller.set({ mode: "home_network" })).rejects.toThrow(
      LISTEN_OVERRIDDEN_MESSAGE,
    );
    expect(saved).toEqual([]);
  });
});
