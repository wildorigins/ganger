import net from "node:net";
import os from "node:os";

import { ConnectionOfferSchema, type ConnectionOffer } from "@getpaseo/protocol/connection-offer";

interface BuildOfferEndpointsArgs {
  listenHost: string;
  port: number;
}

/**
 * This PC's addresses another device can use, best first. Empty while the
 * daemon listens on this PC alone: then there is nothing to pair with.
 */
export function buildOfferEndpoints({ listenHost, port }: BuildOfferEndpointsArgs): string[] {
  const host = listenHost.replace(/^\[|\]$/g, "");
  if (host === "localhost" || isLoopbackIp(host)) return [];

  const isWildcardHost = host === "0.0.0.0" || host === "::";
  if (!isWildcardHost) return [formatEndpoint(host, port)];

  const lanIp = getPrimaryLanIp();
  return lanIp ? [formatEndpoint(lanIp, port)] : [];
}

export function createConnectionOffer(args: {
  serverId: string;
  daemonPublicKeyB64: string;
  endpoints: string[];
}): ConnectionOffer {
  return ConnectionOfferSchema.parse({
    v: 3,
    serverId: args.serverId,
    daemonPublicKeyB64: args.daemonPublicKeyB64,
    endpoints: dedupePreserveOrder(args.endpoints),
  });
}

/**
 * The link points at this PC itself. The offer rides in the fragment, which a
 * browser never sends, and the Ganger app reads it from the link or its QR code.
 */
export function encodeOfferToFragmentUrl(offer: ConnectionOffer): string {
  const json = JSON.stringify(offer);
  const encoded = Buffer.from(json, "utf8").toString("base64url");
  return `http://${offer.endpoints[0]}/#offer=${encoded}`;
}

function formatEndpoint(host: string, port: number): string {
  return net.isIPv6(host) ? `[${host}]:${port}` : `${host}:${port}`;
}

function isLoopbackIp(host: string): boolean {
  return host === "::1" || host.startsWith("127.");
}

function getPrimaryLanIp(): string | null {
  const override = process.env.PASEO_PRIMARY_LAN_IP?.trim();
  if (override) return override;

  const nets = os.networkInterfaces();
  const names = Object.keys(nets).sort();

  for (const name of names) {
    const addrs = nets[name] ?? [];
    for (const addr of addrs) {
      if (addr.family === "IPv4" && !addr.internal) {
        return addr.address;
      }
    }
  }
  return null;
}

function dedupePreserveOrder(values: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}
