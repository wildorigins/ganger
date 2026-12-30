import { describe, expect, test } from "vitest";

import {
  defaultAllowedHosts,
  hostMatches,
  isHostAllowed,
  normalizeHostPattern,
  resolveAllowList,
  setHostEnabled,
} from "./allow-list.js";

describe("normalizeHostPattern", () => {
  test("keeps host names and wildcards, drops scheme, path and port", () => {
    expect(normalizeHostPattern(" API.Example.com ")).toBe("api.example.com");
    expect(normalizeHostPattern("https://openrouter.ai/api/v1")).toBe("openrouter.ai");
    expect(normalizeHostPattern("example.com:8443")).toBe("example.com");
    expect(normalizeHostPattern("*.githubusercontent.com")).toBe("*.githubusercontent.com");
    expect(normalizeHostPattern("127.0.0.1")).toBe("127.0.0.1");
  });

  test("refuses what is not an address", () => {
    for (const value of ["", "   ", "exa mple.com", "*", "*.", "-bad.com", "http://"]) {
      expect(normalizeHostPattern(value)).toBeNull();
    }
  });
});

describe("hostMatches", () => {
  test("a name matches only itself", () => {
    expect(hostMatches("github.com", "github.com")).toBe(true);
    expect(hostMatches("github.com", "GitHub.com.")).toBe(true);
    expect(hostMatches("github.com", "api.github.com")).toBe(false);
    expect(hostMatches("github.com", "evilgithub.com")).toBe(false);
  });

  test("a wildcard matches subdomains but not the domain or look-alikes", () => {
    expect(hostMatches("*.example.com", "a.example.com")).toBe(true);
    expect(hostMatches("*.example.com", "a.b.example.com")).toBe(true);
    expect(hostMatches("*.example.com", "example.com")).toBe(false);
    expect(hostMatches("*.example.com", "badexample.com")).toBe(false);
  });
});

describe("the allow list", () => {
  const defaults = defaultAllowedHosts({
    providers: ["claude", "codex", "unknown"],
    connections: [
      { label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1" },
      { label: "Ollama", baseUrl: "http://127.0.0.1:11434/v1" },
      { label: "Broken", baseUrl: "not a url" },
    ],
  });

  test("allows what the user's agents and connections need, once each", () => {
    const hosts = defaults.map((entry) => entry.host);
    expect(hosts).toEqual(
      expect.arrayContaining([
        "api.anthropic.com",
        "api.openai.com",
        "chatgpt.com",
        "openrouter.ai",
        "127.0.0.1",
        "github.com",
        "registry.npmjs.org",
      ]),
    );
    expect(new Set(hosts).size).toBe(hosts.length);
    expect(defaults.find((entry) => entry.host === "api.anthropic.com")?.reason).toBe(
      "Claude Code, and its plan limits",
    );
  });

  test("Claude Code may renew its own sign-in", () => {
    // Blocking this host let Claude Code's sign-in run out a few hours after each sign-in.
    expect(defaults.find((entry) => entry.host === "platform.claude.com")?.reason).toBe(
      "Claude Code sign-in",
    );
  });

  test("Claude Code may reach the connectors added on claude.ai", () => {
    expect(defaults.find((entry) => entry.host === "mcp-proxy.anthropic.com")?.reason).toBe(
      "Your claude.ai connectors",
    );
    const withoutClaude = defaultAllowedHosts({ providers: ["codex"], connections: [] });
    expect(withoutClaude.map((entry) => entry.host)).not.toContain("mcp-proxy.anthropic.com");
  });

  test("Grok and OpenCode get the hosts their sign-in, plan limits and pictures use", () => {
    const hosts = defaultAllowedHosts({ providers: ["grok", "opencode"], connections: [] }).map(
      (entry) => entry.host,
    );
    expect(hosts).toEqual(
      expect.arrayContaining([
        "x.ai",
        "auth.x.ai",
        "cli-chat-proxy.grok.com",
        "api.x.ai",
        "opencode.ai",
      ]),
    );
  });

  test("user additions join the list and anything can be turned off", () => {
    const entries = resolveAllowList(defaults, {
      allow: ["*.example.com"],
      off: ["registry.npmjs.org"],
    });
    expect(isHostAllowed(entries, "cdn.example.com")).toBe(true);
    expect(isHostAllowed(entries, "registry.npmjs.org")).toBe(false);
    expect(isHostAllowed(entries, "api.anthropic.com")).toBe(true);
    expect(isHostAllowed(entries, "events.example-analytics.io")).toBe(false);
    expect(entries.find((entry) => entry.host === "*.example.com")).toMatchObject({
      source: "user",
      enabled: true,
    });
  });

  test("turning an address on or off keeps the settings minimal", () => {
    let settings = setHostEnabled({}, defaults, "github.com", false);
    expect(settings).toEqual({ allow: [], off: ["github.com"] });
    settings = setHostEnabled(settings, defaults, "github.com", true);
    expect(settings).toEqual({ allow: [], off: [] });
    settings = setHostEnabled(settings, defaults, "update.example-cli.dev", true);
    expect(settings).toEqual({ allow: ["update.example-cli.dev"], off: [] });
  });
});
