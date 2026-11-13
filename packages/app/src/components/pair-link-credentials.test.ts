import { describe, expect, it } from "vitest";
import { PairingTargetTracker } from "./pair-link-credentials";

function offerLink(serverId: string, daemonPublicKeyB64: string): string {
  const offer = Buffer.from(
    JSON.stringify({
      v: 3,
      serverId,
      daemonPublicKeyB64,
      endpoints: ["192.168.1.20:6767"],
    }),
  ).toString("base64url");
  return `http://192.168.1.20:6767/#offer=${offer}`;
}

describe("pairing target password", () => {
  it("clears the password and hides its input when switching hosts", () => {
    const first = offerLink("srv_a", "AAAA");
    const second = offerLink("srv_b", "BBBB");
    const target = new PairingTargetTracker(first);
    expect(target.changeUrl("http://192.168.1.20:6767/#offer=")).toBe(false);
    expect(target.changeUrl(second)).toBe(true);
    expect(target.changeUrl(second)).toBe(false);
  });

  it("clears the direct form credential when its advanced URI changes to a pairing link", () => {
    const target = new PairingTargetTracker("", true);
    expect(target.changeUrl(offerLink("srv_new", "BBBB"))).toBe(true);
  });

  it("keeps the password when a pairing link receives harmless whitespace", () => {
    const link = offerLink("srv_a", "AAAA");
    const target = new PairingTargetTracker(link);
    expect(target.changeUrl(`${link} `)).toBe(false);
  });

  it("recognizes a different host in an offer link after an incomplete edit", () => {
    const target = new PairingTargetTracker(offerLink("srv_a", "AAAA"));
    expect(target.changeUrl("http://192.168.1.20:6767/#offer=")).toBe(false);
    expect(target.changeUrl(offerLink("srv_b", "BBBB"))).toBe(true);
  });

  it("ignores retired relay links", () => {
    const target = new PairingTargetTracker(offerLink("srv_a", "AAAA"));
    expect(target.changeUrl("relay://relay.example:443/srv_b?key=BBBB&ssl=true")).toBe(false);
  });
});
