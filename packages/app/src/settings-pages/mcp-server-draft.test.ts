import { describe, expect, it } from "vitest";
import type { UserMcpServer } from "@ganger/protocol/settings-pages";
import {
  draftFrom,
  joinCommandLine,
  parsePairs,
  serverFromDraft,
  splitCommandLine,
} from "./mcp-server-draft";

describe("MCP server drafts", () => {
  it("splits a command line, keeping quoted words whole", () => {
    expect(splitCommandLine(`npx -y "my server" --root '/a b'`)).toEqual([
      "npx",
      "-y",
      "my server",
      "--root",
      "/a b",
    ]);
    expect(joinCommandLine(["npx", "my server"])).toBe(`npx "my server"`);
  });

  it("reads KEY=value and Header: value lines, and refuses a line without one", () => {
    expect(parsePairs("A=1\n\n B = two ", "=")).toEqual({ A: "1", B: "two" });
    expect(parsePairs("Authorization: Bearer x", ":")).toEqual({ Authorization: "Bearer x" });
    expect(parsePairs("oops", "=")).toBeNull();
  });

  it("builds a server on this PC from its command", () => {
    const draft = { ...draftFrom(null), name: "github", command: "github-mcp --read-only" };
    expect(serverFromDraft(draft, null)).toEqual({
      server: {
        name: "github",
        description: "",
        enabled: true,
        roles: ["worker"],
        transport: { type: "stdio", command: "github-mcp", args: ["--read-only"], env: {} },
      },
    });
  });

  it("builds an online server and keeps an existing one's events transport", () => {
    const existing: UserMcpServer = {
      name: "docs",
      description: "",
      enabled: false,
      roles: ["planner"],
      transport: { type: "sse", url: "https://docs.example.dev/sse", headers: {} },
    };
    const result = serverFromDraft(draftFrom(existing), existing);
    expect(result).toEqual({ server: existing });
  });

  it("says what is missing", () => {
    expect(serverFromDraft(draftFrom(null), null)).toEqual({ problem: "name" });
    expect(serverFromDraft({ ...draftFrom(null), name: "x" }, null)).toEqual({
      problem: "command",
    });
    expect(serverFromDraft({ ...draftFrom(null), name: "ganger", command: "a" }, null)).toEqual({
      problem: "name",
    });
    expect(
      serverFromDraft({ ...draftFrom(null), name: "x", where: "online", url: "nope" }, null),
    ).toEqual({ problem: "url" });
  });
});
