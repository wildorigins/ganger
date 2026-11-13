import type { IncomingMessage } from "node:http";
import {
  SECURE_CHANNEL_SEARCH_PARAM,
  SECURE_CHANNEL_SEARCH_VALUE,
} from "@getpaseo/protocol/daemon-endpoints";

/**
 * Ganger's rule for anything that is not on this PC: it may only open the
 * encrypted channel. Plain WebSocket sessions, the HTTP API, MCP and the
 * service proxy answer this PC alone, even when the daemon listens on the
 * home network for a phone.
 *
 * A request over a Unix socket or named pipe has no remote address and can
 * only come from this PC.
 */
export function isFromThisPc(remoteAddress: string | undefined): boolean {
  if (remoteAddress === undefined) return true;
  const normalized = remoteAddress.toLowerCase();
  if (normalized === "::1" || normalized === "0:0:0:0:0:0:0:1") return true;
  const ipv4 = normalized.startsWith("::ffff:") ? normalized.slice("::ffff:".length) : normalized;
  return ipv4.startsWith("127.");
}

export function isRequestFromThisPc(request: IncomingMessage): boolean {
  return isFromThisPc(request.socket?.remoteAddress);
}

export function isSecureChannelRequest(request: IncomingMessage): boolean {
  if (!request.url) return false;
  const url = new URL(request.url, "http://daemon.invalid");
  return url.searchParams.get(SECURE_CHANNEL_SEARCH_PARAM) === SECURE_CHANNEL_SEARCH_VALUE;
}

export const NOT_THIS_PC_MESSAGE =
  "Only this PC can use this address. Other devices connect with the pairing link.";
