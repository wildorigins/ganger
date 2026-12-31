import { expect, test } from "vitest";
import { parseHostTarget } from "./host-target.js";

test.each([
  ["127.0.0.1:6767", "tcp://127.0.0.1:6767"],
  ["4321", "tcp://127.0.0.1:4321"],
  ["[::1]:4321", "tcp://[::1]:4321"],
  ["unix:///tmp/ganger.sock", "unix:///tmp/ganger.sock"],
  ["pipe://\\\\.\\pipe\\ganger", "pipe://\\\\.\\pipe\\ganger"],
  ["wss://example.com/custom?token=secret", "wss://example.com"],
  ["tcp://example.com:6767?password=secret", "tcp://example.com:6767"],
])(
  "the shared connector accepts %s and exposes only safe display text",
  (connection, description) => {
    expect(parseHostTarget(connection).description).toBe(description);
  },
);
test("SSH daemon credentials are separate from SSH authentication and excluded from display text", () => {
  expect(parseHostTarget("ssh://deploy@build-box:2222?daemonPort=7777&password=secret")).toEqual({
    kind: "ssh",
    ssh: { host: "deploy@build-box", sshPort: 2222, daemonPort: 7777 },
    password: "secret",
    description: "ssh://build-box:2222 (daemon port 7777)",
  });
});
test("a PC linked in Wild OS is named by its device id", () => {
  expect(parseHostTarget("link://5d4cf0c91d5a")).toEqual({
    kind: "link",
    deviceId: "5d4cf0c91d5a",
    description: "linked in Wild OS",
  });
});
test.each([
  "",
  "link://",
  "link://a/b",
  "ssh://-bad",
  "ssh://user:secret@host",
  "ssh://host?unknown=secret",
  "unix://",
  "tcp://host:0",
  "C:\\Users\\socket",
  "alice:example-secret@localhost:6767",
  "not-a-scheme://localhost:6767",
  "localhost/path:6767",
  "localhost?password=example-secret:6767",
  "localhost#example-secret:6767",
  "tcp://localhost/path:6767",
  "relay://alice:example-secret@localhost:6767/server?key=private",
])("invalid target syntax is rejected without echoing %s", (connection) => {
  expect(() => parseHostTarget(connection)).toThrow("Invalid host connection");
});

test("SSH aliases and DNS names retain their connection semantics", () => {
  expect(parseHostTarget("build-box.example.:6767").description).toBe(
    "tcp://build-box.example.:6767",
  );
  expect(parseHostTarget("ssh://deploy@my_ssh-alias")).toMatchObject({
    kind: "ssh",
    ssh: { host: "deploy@my_ssh-alias" },
  });
});

test("encoded SSH usernames cannot leak into the target description", () => {
  expect(parseHostTarget("ssh://alice%3Aexample-secret@my-alias").description).toBe(
    "ssh://my-alias (daemon port 6767)",
  );
});

test("pairing offers cannot publish a credential-bearing or malformed authority", () => {
  for (const endpoint of [
    "alice:example-secret@localhost:6767",
    "localhost/path:6767",
    "localhost?token=example-secret:6767",
  ]) {
    const offer = {
      v: 3,
      serverId: "srv_test",
      daemonPublicKeyB64: "private-key",
      endpoints: [endpoint],
    };
    const url = `http://192.168.1.20:6767/#offer=${Buffer.from(JSON.stringify(offer)).toString("base64url")}`;
    expect(() => parseHostTarget(url)).toThrow("Invalid host connection");
  }
});

test("a pairing link opens the encrypted channel to the PC's first address", () => {
  const offer = {
    v: 3,
    serverId: "srv_test",
    daemonPublicKeyB64: "daemon-key",
    endpoints: ["192.168.1.20:6767", "100.64.0.7:6767"],
  };
  const url = `http://192.168.1.20:6767/#offer=${Buffer.from(JSON.stringify(offer)).toString("base64url")}`;
  expect(parseHostTarget(url)).toEqual({
    kind: "socket",
    url: "ws://192.168.1.20:6767/ws?channel=secure",
    offer,
    description: "pairing link for 192.168.1.20:6767",
  });
});
