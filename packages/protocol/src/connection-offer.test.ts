import { describe, expect, it } from "vitest";

import {
  ConnectionOfferSchema,
  decodeOfferFragmentPayload,
  parseConnectionOfferFromUrl,
} from "./connection-offer.js";

function encodeBase64UrlNoPadUtf8(input: string): string {
  return Buffer.from(input, "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

describe("connection offer", () => {
  const offer = {
    v: 3,
    serverId: "server-123",
    daemonPublicKeyB64: "pubkey",
    endpoints: ["192.168.1.20:6767"],
  };

  it("decodes base64url JSON payloads", () => {
    expect(decodeOfferFragmentPayload(encodeBase64UrlNoPadUtf8(JSON.stringify(offer)))).toEqual(
      offer,
    );
  });

  it("parses connection offers from pairing links that point at the PC", () => {
    const encoded = encodeBase64UrlNoPadUtf8(JSON.stringify(offer));
    expect(parseConnectionOfferFromUrl(`http://192.168.1.20:6767/#offer=${encoded}`)).toEqual(
      offer,
    );
  });

  it("rejects an offer with no address to reach the PC", () => {
    expect(() => ConnectionOfferSchema.parse({ ...offer, endpoints: [] })).toThrow();
  });

  it("rejects relay offers", () => {
    expect(() =>
      ConnectionOfferSchema.parse({
        v: 2,
        serverId: "server-123",
        daemonPublicKeyB64: "pubkey",
        relay: { endpoint: "relay.example.com:443" },
      }),
    ).toThrow();
  });

  it("returns null when the URL has no offer fragment", () => {
    expect(parseConnectionOfferFromUrl("http://192.168.1.20:6767/pair")).toBeNull();
  });
});
