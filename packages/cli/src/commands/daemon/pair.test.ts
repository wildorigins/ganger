import { mkdtemp, rm, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, test, expect } from "vitest";
import { openToHomeNetwork, resolveLocalPairingOffer } from "./pair.js";

const ORIGINAL_LAN_IP = process.env.PASEO_PRIMARY_LAN_IP;

afterEach(() => {
  if (ORIGINAL_LAN_IP === undefined) delete process.env.PASEO_PRIMARY_LAN_IP;
  else process.env.PASEO_PRIMARY_LAN_IP = ORIGINAL_LAN_IP;
});

test("offline pairing offers nothing until the home network is opened, then points at this PC", async () => {
  process.env.PASEO_PRIMARY_LAN_IP = "192.168.1.12";
  const root = await mkdtemp(path.join(tmpdir(), "paseo-offline-pair-"));
  const home = path.join(root, "home");
  try {
    expect(await resolveLocalPairingOffer({ paseoHome: home })).toEqual({
      available: false,
      url: null,
      qr: null,
    });
    expect(existsSync(home)).toBe(false);

    expect(openToHomeNetwork(home)).toBe("0.0.0.0:6767");
    expect(JSON.parse(await readFile(path.join(home, "config.json"), "utf8")).daemon.listen).toBe(
      "0.0.0.0:6767",
    );

    const offer = await resolveLocalPairingOffer({ paseoHome: home });
    expect(offer.available).toBe(true);
    expect(offer.url?.startsWith("http://192.168.1.12:6767/#offer=")).toBe(true);
    expect(existsSync(path.join(home, "server-id"))).toBe(true);
    expect(existsSync(path.join(home, "daemon-keypair.json"))).toBe(true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("opening the home network keeps the configured port", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "paseo-home-network-"));
  const home = path.join(root, "home");
  try {
    openToHomeNetwork(home);
    const config = JSON.parse(await readFile(path.join(home, "config.json"), "utf8"));
    config.daemon.listen = "127.0.0.1:7123";
    const { writeFile } = await import("node:fs/promises");
    await writeFile(path.join(home, "config.json"), JSON.stringify(config));
    expect(openToHomeNetwork(home)).toBe("0.0.0.0:7123");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
