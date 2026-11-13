import type os from "node:os";
import { describe, expect, test } from "vitest";

import { deviceAccessOf, findVpnAddresses, listenForDeviceAccess } from "./device-access.js";

function nic(address: string, family: "IPv4" | "IPv6" = "IPv4"): os.NetworkInterfaceInfo {
  return {
    address,
    family,
    internal: false,
    netmask: "",
    mac: "",
    cidr: null,
    ...(family === "IPv6" ? { scopeid: 0 } : {}),
  } as os.NetworkInterfaceInfo;
}

describe("deviceAccessOf", () => {
  test("loopback is this PC only", () => {
    expect(deviceAccessOf({ type: "tcp", host: "127.0.0.1", port: 6767 })).toEqual({
      mode: "this_pc",
      vpnAddress: null,
    });
    expect(deviceAccessOf({ type: "tcp", host: "::1", port: 6767 }).mode).toBe("this_pc");
    expect(deviceAccessOf({ type: "socket", path: "/tmp/ganger.sock" }).mode).toBe("this_pc");
  });

  test("every address is the home network", () => {
    expect(deviceAccessOf({ type: "tcp", host: "0.0.0.0", port: 6767 }).mode).toBe("home_network");
    expect(deviceAccessOf({ type: "tcp", host: "::", port: 6767 }).mode).toBe("home_network");
  });

  test("one other address is the VPN", () => {
    expect(deviceAccessOf({ type: "tcp", host: "100.101.102.103", port: 6767 })).toEqual({
      mode: "vpn",
      vpnAddress: "100.101.102.103",
    });
  });
});

describe("listenForDeviceAccess", () => {
  test("keeps the port", () => {
    expect(listenForDeviceAccess({ mode: "this_pc", vpnAddress: null }, 7000)).toBe(
      "127.0.0.1:7000",
    );
    expect(listenForDeviceAccess({ mode: "home_network", vpnAddress: null }, 7000)).toBe(
      "0.0.0.0:7000",
    );
    expect(listenForDeviceAccess({ mode: "vpn", vpnAddress: " 100.64.0.9 " }, 7000)).toBe(
      "100.64.0.9:7000",
    );
    expect(listenForDeviceAccess({ mode: "vpn", vpnAddress: "fd7a:115c:a1e0::9" }, 7000)).toBe(
      "[fd7a:115c:a1e0::9]:7000",
    );
  });

  test("a VPN address must be one specific IP address", () => {
    for (const vpnAddress of [null, "", "my-pc.tailnet", "0.0.0.0", "127.0.0.1"]) {
      expect(() => listenForDeviceAccess({ mode: "vpn", vpnAddress }, 6767)).toThrow();
    }
  });
});

describe("findVpnAddresses", () => {
  test("finds Tailscale and WireGuard addresses, Tailscale and IPv4 first", () => {
    const found = findVpnAddresses({
      eth0: [nic("192.168.1.20")],
      lo: [{ ...nic("127.0.0.1"), internal: true }],
      tailscale0: [nic("fd7a:115c:a1e0::5", "IPv6"), nic("100.88.1.2")],
      wg0: [nic("10.8.0.2")],
      wlan0: [nic("fe80::1", "IPv6")],
    });
    expect(found).toEqual([
      { address: "100.88.1.2", interfaceName: "tailscale0" },
      { address: "fd7a:115c:a1e0::5", interfaceName: "tailscale0" },
      { address: "10.8.0.2", interfaceName: "wg0" },
    ]);
  });

  test("a Tailscale address counts under any interface name", () => {
    expect(
      findVpnAddresses({ "Tailscale Tunnel": [nic("100.100.1.1")], eth1: [nic("100.20.0.1")] }),
    ).toEqual([{ address: "100.100.1.1", interfaceName: "Tailscale Tunnel" }]);
  });
});
