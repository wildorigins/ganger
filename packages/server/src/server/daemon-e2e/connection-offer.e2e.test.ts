import { afterEach, describe, expect, test } from "vitest";
import path from "node:path";
import os from "node:os";
import { mkdtemp, rm } from "node:fs/promises";

import { generateLocalPairingOffer } from "../pairing-offer.js";
import { createTestGangerDaemon } from "../test-utils/ganger-daemon.js";

function decodeOfferFromFragmentUrl(url: string): {
  v: number;
  serverId: string;
  daemonPublicKeyB64: string;
  endpoints: string[];
} {
  const marker = "#offer=";
  const idx = url.indexOf(marker);
  if (idx === -1) {
    throw new Error(`missing ${marker} fragment: ${url}`);
  }
  const json = Buffer.from(url.slice(idx + marker.length), "base64url").toString("utf8");
  return JSON.parse(json);
}

async function offerUrlFor(gangerHome: string, listen: string): Promise<string> {
  const pairing = await generateLocalPairingOffer({ gangerHome, listen, includeQr: false });
  if (!pairing.url) throw new Error("Expected a pairing URL");
  return pairing.url;
}

describe("pairing offer (daemon E2E)", () => {
  const ORIGINAL_ENV = { ...process.env };

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  test("points the link at this PC's home network address", async () => {
    process.env.GANGER_PRIMARY_LAN_IP = "192.168.1.12";
    const daemon = await createTestGangerDaemon({ listen: "0.0.0.0" });
    try {
      const listen = `0.0.0.0:${daemon.port}`;
      const url = await offerUrlFor(daemon.gangerHome, listen);
      expect(url.startsWith(`http://192.168.1.12:${daemon.port}/#offer=`)).toBe(true);

      const offer = decodeOfferFromFragmentUrl(url);
      expect(offer.v).toBe(3);
      expect(offer.serverId.startsWith("srv_")).toBe(true);
      expect(offer.endpoints).toEqual([`192.168.1.12:${daemon.port}`]);
      expect(offer.daemonPublicKeyB64.length).toBeGreaterThan(0);
      expect("relay" in offer).toBe(false);
    } finally {
      await daemon.close();
    }
  });

  test("offers nothing while only this PC can connect", async () => {
    const daemon = await createTestGangerDaemon();
    try {
      const pairing = await generateLocalPairingOffer({
        gangerHome: daemon.gangerHome,
        listen: `127.0.0.1:${daemon.port}`,
        includeQr: false,
      });
      expect(pairing).toEqual({ available: false, url: null, qr: null });
    } finally {
      await daemon.close();
    }
  });

  test("keeps serverId and daemon key across daemon restarts", async () => {
    process.env.GANGER_PRIMARY_LAN_IP = "192.168.1.12";
    const tempHomeRoot = await mkdtemp(path.join(os.tmpdir(), "ganger-offer-home-"));
    const staticDirs: string[] = [];
    try {
      const daemon1 = await createTestGangerDaemon({
        listen: "0.0.0.0",
        gangerHomeRoot: tempHomeRoot,
        cleanup: false,
      });
      staticDirs.push(daemon1.staticDir);
      const offer1 = decodeOfferFromFragmentUrl(
        await offerUrlFor(daemon1.gangerHome, `0.0.0.0:${daemon1.port}`),
      );
      await daemon1.close();

      const daemon2 = await createTestGangerDaemon({
        listen: "0.0.0.0",
        gangerHomeRoot: tempHomeRoot,
        cleanup: false,
      });
      staticDirs.push(daemon2.staticDir);
      try {
        const offer2 = decodeOfferFromFragmentUrl(
          await offerUrlFor(daemon2.gangerHome, `0.0.0.0:${daemon2.port}`),
        );
        expect(offer2.serverId).toBe(offer1.serverId);
        expect(offer2.daemonPublicKeyB64).toBe(offer1.daemonPublicKeyB64);
      } finally {
        await daemon2.close();
      }
    } finally {
      await rm(tempHomeRoot, { recursive: true, force: true });
      for (const dir of staticDirs) await rm(dir, { recursive: true, force: true });
    }
  });
});
