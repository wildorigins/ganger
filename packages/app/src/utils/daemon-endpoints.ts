import {
  buildDaemonWebSocketUrl,
  buildSecureDaemonWebSocketUrl,
  deriveLabelFromEndpoint,
  extractHostPortFromWebSocketUrl,
  normalizeHostPort,
  parseConnectionUri,
  parseHostPort,
  serializeConnectionUri,
  serializeConnectionUriForStorage,
  type HostPortParts,
} from "@getpaseo/protocol/daemon-endpoints";

export { decodeOfferFragmentPayload } from "@getpaseo/protocol/connection-offer";

export type { HostPortParts };

export {
  buildDaemonWebSocketUrl,
  buildSecureDaemonWebSocketUrl,
  deriveLabelFromEndpoint,
  extractHostPortFromWebSocketUrl,
  normalizeHostPort,
  parseConnectionUri,
  parseHostPort,
  serializeConnectionUri,
  serializeConnectionUriForStorage,
};
