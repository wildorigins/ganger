import { describe, expect, it } from "vitest";
import { readShellCommand } from "./shell-command";

describe("readShellCommand", () => {
  const read = (text: string, over: { hasAttachments?: boolean; isSupported?: boolean } = {}) =>
    readShellCommand({ text, hasAttachments: false, isSupported: true, ...over });

  it("takes what follows the !", () => {
    expect(read("!git status")).toBe("git status");
    expect(read("! npm test\n")).toBe("npm test");
  });

  it("leaves everything else as a message", () => {
    expect(read("git status")).toBeNull();
    expect(read("wow!")).toBeNull();
    expect(read("!")).toBeNull();
    expect(read("!ls", { hasAttachments: true })).toBeNull();
    expect(read("!ls", { isSupported: false })).toBeNull();
  });
});
