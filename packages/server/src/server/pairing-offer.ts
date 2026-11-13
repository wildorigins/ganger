import type { Logger } from "pino";

import { parseListenString } from "./listen-target.js";
import {
  buildOfferEndpoints,
  createConnectionOffer,
  encodeOfferToFragmentUrl,
} from "./connection-offer.js";
import { loadOrCreateDaemonKeyPair } from "./daemon-keypair.js";
import { renderPairingQr } from "./pairing-qr.js";
import { getOrCreateServerId } from "./server-id.js";

export interface LocalPairingOffer {
  /** False while the daemon listens on this PC alone, so no other device can reach it. */
  available: boolean;
  url: string | null;
  qr: string | null;
}

export async function generateLocalPairingOffer(args: {
  gangerHome: string;
  /** The daemon's listen address, such as `0.0.0.0:6767`. */
  listen: string | null;
  includeQr?: boolean;
  logger?: Logger;
}): Promise<LocalPairingOffer> {
  const endpoints = resolveOfferEndpoints(args.listen);
  if (endpoints.length === 0) {
    return { available: false, url: null, qr: null };
  }

  const serverId = getOrCreateServerId(args.gangerHome, { logger: args.logger });
  const daemonKeyPair = await loadOrCreateDaemonKeyPair(args.gangerHome, args.logger);
  const offer = createConnectionOffer({
    serverId,
    daemonPublicKeyB64: daemonKeyPair.publicKeyB64,
    endpoints,
  });
  const url = encodeOfferToFragmentUrl(offer);

  if (args.includeQr === false) {
    return { available: true, url, qr: null };
  }

  let qr: string | null = null;
  try {
    qr = await renderPairingQr(url);
  } catch (error) {
    args.logger?.debug({ error }, "Failed to render pairing QR");
  }

  return { available: true, url, qr };
}

function resolveOfferEndpoints(listen: string | null): string[] {
  if (!listen) return [];
  const target = parseListenString(listen);
  if (target.type !== "tcp") return [];
  return buildOfferEndpoints({ listenHost: target.host, port: target.port });
}
