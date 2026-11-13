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
} from "@ganger/protocol/daemon-endpoints";

export { decodeOfferFragmentPayload } from "@ganger/protocol/connection-offer";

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
