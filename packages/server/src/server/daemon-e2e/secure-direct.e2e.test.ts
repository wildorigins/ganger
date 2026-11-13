import os from "node:os";
import { WebSocket } from "ws";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { exportPublicKey, generateKeyPair } from "@ganger/secure-channel/e2ee";
import {
  buildDaemonWebSocketUrl,
  buildSecureDaemonWebSocketUrl,
} from "@ganger/protocol/daemon-endpoints";

import { loadOrCreateDaemonKeyPair } from "../daemon-keypair.js";
import { DaemonClient } from "../test-utils/daemon-client.js";
import { createTestGangerDaemon } from "../test-utils/ganger-daemon.js";

// Another device is simulated by reaching the daemon through this PC's own LAN
// address: the daemon then sees a non-loopback peer, exactly as it would a phone.
function findLanAddress(): string | null {
  for (const addresses of Object.values(os.networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family === "IPv4" && !address.internal) return address.address;
    }
  }
  return null;
}

const lanAddress = findLanAddress();

describe.skipIf(!lanAddress)("another device on the home network", () => {
  let daemon: Awaited<ReturnType<typeof createTestGangerDaemon>>;
  let endpoint: string;
  let daemonPublicKeyB64: string;

  beforeAll(async () => {
    daemon = await createTestGangerDaemon({ listen: "0.0.0.0" });
    endpoint = `${lanAddress}:${daemon.port}`;
    daemonPublicKeyB64 = (await loadOrCreateDaemonKeyPair(daemon.gangerHome)).publicKeyB64;
  }, 60_000);

  afterAll(async () => {
    await daemon?.close();
  });

  test("cannot reach the HTTP API", async () => {
    const response = await fetch(`http://${endpoint}/api/health`);
    expect(response.status).toBe(403);
  });

  test("cannot open an unencrypted session", async () => {
    const status = await new Promise<number>((resolve, reject) => {
      const socket = new WebSocket(buildDaemonWebSocketUrl(endpoint, { useTls: false }));
      socket.on("unexpected-response", (_request, response) => {
        resolve(response.statusCode ?? 0);
        socket.terminate();
      });
      socket.on("open", () => {
        socket.close();
        reject(new Error("An unencrypted socket from another device was accepted"));
      });
      socket.on("error", () => undefined);
    });
    expect(status).toBe(403);
  });

  test("connects over the encrypted channel with the daemon's key", async () => {
    const client = new DaemonClient({
      url: buildSecureDaemonWebSocketUrl(endpoint, { useTls: false }),
      e2ee: { enabled: true, daemonPublicKeyB64, minimumMode: "protected" },
      reconnect: { enabled: false },
    });
    try {
      await client.connect();
      const agents = await client.fetchAgents();
      expect(agents.entries).toEqual([]);
    } finally {
      await client.close();
    }
  });

  test("cannot connect with a different key", async () => {
    const stranger = generateKeyPair();
    const client = new DaemonClient({
      url: buildSecureDaemonWebSocketUrl(endpoint, { useTls: false }),
      e2ee: {
        enabled: true,
        daemonPublicKeyB64: exportPublicKey(stranger.publicKey),
        minimumMode: "protected",
      },
      reconnect: { enabled: false },
    });
    try {
      await expect(client.connect()).rejects.toThrow();
    } finally {
      await client.close();
    }
  });

  test("this PC still connects without the encrypted channel", async () => {
    const client = new DaemonClient({
      url: buildDaemonWebSocketUrl(`127.0.0.1:${daemon.port}`, { useTls: false }),
      reconnect: { enabled: false },
    });
    try {
      await client.connect();
      expect((await client.fetchAgents()).entries).toEqual([]);
    } finally {
      await client.close();
    }
  });
});
