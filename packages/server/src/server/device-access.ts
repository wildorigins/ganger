import net from "node:net";
import os from "node:os";

import type { ListenTarget } from "./listen-target.js";

/**
 * Who else can reach this daemon. Phones and other PCs only ever get the
 * encrypted channel (see `this-pc-only.ts`); this decides which addresses
 * the daemon listens on for them.
 */
export type DeviceAccessMode = "this_pc" | "home_network" | "vpn";

export interface DeviceAccessSetting {
  mode: DeviceAccessMode;
  /** The address the daemon listens on in `vpn` mode, otherwise null. */
  vpnAddress: string | null;
}

export interface VpnAddressCandidate {
  address: string;
  interfaceName: string;
}

export function deviceAccessOf(target: ListenTarget): DeviceAccessSetting {
  if (target.type !== "tcp") return { mode: "this_pc", vpnAddress: null };
  const host = stripBrackets(target.host);
  if (host === "localhost" || isLoopbackAddress(host)) return { mode: "this_pc", vpnAddress: null };
  if (isWildcardAddress(host)) return { mode: "home_network", vpnAddress: null };
  return { mode: "vpn", vpnAddress: host };
}

/** The `daemon.listen` value for a setting, keeping the daemon's port. */
export function listenForDeviceAccess(setting: DeviceAccessSetting, port: number): string {
  switch (setting.mode) {
    case "this_pc":
      return `127.0.0.1:${port}`;
    case "home_network":
      return `0.0.0.0:${port}`;
    case "vpn": {
      const address = stripBrackets(setting.vpnAddress?.trim() ?? "");
      if (!net.isIP(address)) {
        throw new Error("Enter this PC's address on your VPN, such as 100.101.102.103.");
      }
      if (isLoopbackAddress(address) || isWildcardAddress(address)) {
        throw new Error("That is not a VPN address. Pick the address your VPN gave this PC.");
      }
      return net.isIPv6(address) ? `[${address}]:${port}` : `${address}:${port}`;
    }
  }
}

const VPN_INTERFACE_PATTERN = /^(tailscale|ts\d|wg|wt\d|utun|tun|nordlynx|zt|mullvad|proton)/i;

/**
 * Addresses this PC has on VPN interfaces (Tailscale, WireGuard and similar),
 * read from the local interface list only. Tailscale's 100.64.0.0/10 range
 * counts whatever the interface is called.
 */
export function findVpnAddresses(
  interfaces: NodeJS.Dict<os.NetworkInterfaceInfo[]> = os.networkInterfaces(),
): VpnAddressCandidate[] {
  const found: Array<VpnAddressCandidate & { rank: number }> = [];
  for (const interfaceName of Object.keys(interfaces).sort()) {
    for (const info of interfaces[interfaceName] ?? []) {
      if (info.internal) continue;
      const address = info.address.split("%")[0] ?? info.address;
      if (net.isIPv6(address) && address.toLowerCase().startsWith("fe80:")) continue;
      const tailscaleRange = isTailscaleAddress(address);
      if (!tailscaleRange && !VPN_INTERFACE_PATTERN.test(interfaceName)) continue;
      const rank = (tailscaleRange ? 0 : 2) + (info.family === "IPv4" ? 0 : 1);
      found.push({ address, interfaceName, rank });
    }
  }
  return found
    .sort((a, b) => a.rank - b.rank)
    .map(({ address, interfaceName }) => ({ address, interfaceName }));
}

function isTailscaleAddress(address: string): boolean {
  if (net.isIPv4(address)) {
    const [first, second] = address.split(".").map(Number);
    return first === 100 && second !== undefined && second >= 64 && second <= 127;
  }
  return address.toLowerCase().startsWith("fd7a:115c:a1e0:");
}

export function stripBrackets(host: string): string {
  return host.replace(/^\[|\]$/g, "");
}

export function isWildcardAddress(host: string): boolean {
  const bare = stripBrackets(host);
  return bare === "0.0.0.0" || bare === "::";
}

export function isLoopbackAddress(host: string): boolean {
  const bare = stripBrackets(host).toLowerCase();
  if (bare === "::1") return true;
  const ipv4 = bare.startsWith("::ffff:") ? bare.slice("::ffff:".length) : bare;
  return ipv4.startsWith("127.");
}
