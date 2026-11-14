import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pino from "pino";
import { afterEach, expect, test, vi } from "vitest";
import { UsageSourceRegistry, type RenewSignIn } from "./index.js";
import {
  discover as discoverClaude,
  fetchUsage as fetchClaudeUsage,
} from "../../../../../../plugins/claude-usage-source/server/usage.js";
import { inputSchema as claudeInputSchema } from "../../../../../../plugins/claude-usage-source/shared/input.js";
import {
  discover as discoverCodex,
  fetchUsage as fetchCodexUsage,
} from "../../../../../../plugins/codex-usage-source/server/usage.js";
import { inputSchema as codexInputSchema } from "../../../../../../plugins/codex-usage-source/shared/input.js";

const homes: string[] = [];
afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => rm(home, { recursive: true, force: true })));
});

const HOUR = 3_600_000;
let tokenCount = 0;

async function claudeHome(oauth: Record<string, unknown>) {
  const home = await mkdtemp(join(tmpdir(), "ganger-renewal-"));
  homes.push(home);
  await mkdir(join(home, ".claude"), { recursive: true });
  const path = join(home, ".claude", ".credentials.json");
  const write = (next: Record<string, unknown>) =>
    writeFile(path, JSON.stringify({ claudeAiOauth: next }));
  await write({ subscriptionType: "max", rateLimitTier: "default_claude_max_20x", ...oauth });
  return { home, path, write };
}

/** Anthropic's usage and profile endpoints, accepting only the tokens marked live. */
function anthropic(live: Set<string>) {
  const seen: string[] = [];
  const fetchApi = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const token = new Headers(init?.headers).get("Authorization")?.replace("Bearer ", "") ?? "";
    seen.push(`${new URL(String(url)).pathname} ${token}`);
    if (!live.has(token)) return new Response("{}", { status: 401 });
    if (String(url).endsWith("/api/oauth/profile"))
      return Response.json({
        account: { uuid: "account", email: "dan@example.com" },
        organization: { uuid: "org" },
      });
    return Response.json({ five_hour: { utilization: 62, resets_at: null } });
  }) as unknown as typeof fetch;
  return { fetchApi, seen };
}

function claudeRegistry(input: {
  home: string;
  fetchApi: typeof fetch;
  renewSignIn: RenewSignIn;
  now?: () => number;
}) {
  const lookup = { home: input.home, env: {}, platform: "linux" as const };
  const registry = new UsageSourceRegistry(
    input.now ?? Date.now,
    300_000,
    pino({ level: "silent" }),
    undefined,
    undefined,
    undefined,
    input.renewSignIn,
  );
  registry.register({
    id: "claude",
    label: "Claude",
    discover: (scope) => discoverClaude(scope, lookup, input.fetchApi),
    fetch: (value) => fetchClaudeUsage(claudeInputSchema.parse(value), input.fetchApi, lookup),
  });
  return registry;
}

function claudeReport(reports: Awaited<ReturnType<UsageSourceRegistry["listReports"]>>) {
  const entry = reports.find((report) => report.sourceId === "claude");
  if (!entry) throw new Error("No Claude report");
  return entry.report;
}

function freshToken() {
  tokenCount += 1;
  return `sk-ant-oat01-test-${tokenCount}`;
}

test("an expired Claude sign-in is renewed by Claude Code and the limits come back", async () => {
  const stale = freshToken();
  const renewed = freshToken();
  const { home, path, write } = await claudeHome({
    accessToken: stale,
    refreshToken: "refresh-1",
    expiresAt: Date.now() - 5 * HOUR,
  });
  const { fetchApi, seen } = anthropic(new Set([renewed]));
  // Stands in for `claude auth status`: Claude Code renews the token and rewrites its file.
  const renewSignIn = vi.fn<RenewSignIn>(async () => {
    await write({ accessToken: renewed, refreshToken: "refresh-2", expiresAt: Date.now() + HOUR });
    return "renewed";
  });
  const registry = claudeRegistry({ home, fetchApi, renewSignIn });

  const report = claudeReport(await registry.listReports());

  expect(renewSignIn).toHaveBeenCalledWith("claude", "expired");
  expect(report).toMatchObject({ status: "available", windows: [{ id: "five_hour" }] });
  expect(seen).toContain(`/api/oauth/usage ${renewed}`);
  expect(seen.some((call) => call.endsWith(stale))).toBe(false);
  expect(JSON.parse(await readFile(path, "utf8")).claudeAiOauth.refreshToken).toBe("refresh-2");
});

test("a refresh token Anthropic refuses asks for Sign in again, naming Claude Code", async () => {
  const { home, write } = await claudeHome({
    accessToken: freshToken(),
    refreshToken: "revoked",
    expiresAt: Date.now() - HOUR,
  });
  const { fetchApi } = anthropic(new Set());
  // Claude Code empties the stored tokens when the refresh token is refused.
  const renewSignIn = vi.fn<RenewSignIn>(async () => {
    await write({ accessToken: "", refreshToken: "", expiresAt: 0 });
    return "renewed";
  });
  const registry = claudeRegistry({ home, fetchApi, renewSignIn });

  const report = claudeReport(await registry.listReports());

  expect(report).toEqual({
    status: "unavailable",
    problem: { kind: "rejected", status: 401, signIn: "claude" },
  });
  // Signed out stays signed out without asking Claude Code again.
  renewSignIn.mockClear();
  expect(claudeReport(await registry.listReports({ forceRefresh: true }))).toEqual(report);
  expect(renewSignIn).not.toHaveBeenCalled();
});

test("a renewal that cannot finish says Ganger tries again, not sign in again", async () => {
  const { home } = await claudeHome({
    accessToken: freshToken(),
    refreshToken: "refresh",
    expiresAt: Date.now() - HOUR,
  });
  const { fetchApi } = anthropic(new Set());
  const registry = claudeRegistry({ home, fetchApi, renewSignIn: async () => "failed" });

  const report = claudeReport(await registry.listReports());

  expect(report).toMatchObject({
    status: "unavailable",
    problem: { kind: "expired", renewFailed: true },
  });
  expect(report.status === "unavailable" && report.problem).not.toHaveProperty("signIn");
  expect(report.status === "unavailable" && report.problem).not.toHaveProperty("refreshedBy");
});

test("Claude Code is asked once in two minutes, however often the limits refresh", async () => {
  let now = Date.now();
  const { home } = await claudeHome({
    accessToken: freshToken(),
    refreshToken: "refresh",
    expiresAt: now - HOUR,
  });
  const { fetchApi } = anthropic(new Set());
  const renewSignIn = vi.fn<RenewSignIn>(async () => "failed");
  const registry = claudeRegistry({ home, fetchApi, renewSignIn, now: () => now });

  await registry.listReports({ forceRefresh: true });
  await registry.listReports({ forceRefresh: true });
  expect(renewSignIn).toHaveBeenCalledTimes(1);
  now += 121_000;
  await registry.listReports({ forceRefresh: true });
  expect(renewSignIn).toHaveBeenCalledTimes(2);
});

test("a token Anthropic turns away early is renewed too, then signs in again if that fails", async () => {
  const { home } = await claudeHome({
    accessToken: freshToken(),
    refreshToken: "refresh",
    expiresAt: Date.now() + HOUR,
  });
  const { fetchApi } = anthropic(new Set());
  const renewSignIn = vi.fn<RenewSignIn>(async () => "renewed");
  const registry = claudeRegistry({ home, fetchApi, renewSignIn });

  const report = claudeReport(await registry.listReports());

  expect(renewSignIn).toHaveBeenCalledWith("claude", "rejected");
  expect(report).toEqual({
    status: "unavailable",
    problem: { kind: "rejected", status: 401, signIn: "claude" },
  });
});

test("a login another tool keeps is left to that tool", async () => {
  const home = await mkdtemp(join(tmpdir(), "ganger-renewal-pi-"));
  homes.push(home);
  await mkdir(join(home, ".pi", "agent"), { recursive: true });
  await writeFile(
    join(home, ".pi", "agent", "auth.json"),
    JSON.stringify({ anthropic: { type: "oauth", access: freshToken(), expires: 1 } }),
  );
  const { fetchApi } = anthropic(new Set());
  const renewSignIn = vi.fn<RenewSignIn>(async () => null);
  const registry = claudeRegistry({ home, fetchApi, renewSignIn });

  const [entry] = await registry.listReports();

  expect(renewSignIn).toHaveBeenCalledWith("pi", "expired");
  expect(entry?.report).toMatchObject({
    status: "unavailable",
    problem: { kind: "expired", refreshedBy: "pi" },
  });
  expect(entry?.report.status === "unavailable" && entry.report.problem).not.toHaveProperty(
    "signIn",
  );
});

function jwt(claims: Record<string, unknown>) {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none" })}.${part(claims)}.signature`;
}

test("Codex's expired access token is noticed from the token itself and renewed by Codex", async () => {
  const home = await mkdtemp(join(tmpdir(), "ganger-renewal-codex-"));
  homes.push(home);
  const authPath = join(home, ".codex", "auth.json");
  await mkdir(join(home, ".codex"), { recursive: true });
  const auth = (token: string) =>
    writeFile(authPath, JSON.stringify({ tokens: { access_token: token, account_id: "acct" } }));
  const stale = jwt({ exp: Math.floor(Date.now() / 1000) - 3600, n: 1 });
  const renewed = jwt({ exp: Math.floor(Date.now() / 1000) + 3600, n: 2 });
  await auth(stale);
  const used: string[] = [];
  const fetchApi = (async (_url: string | URL | Request, init?: RequestInit) => {
    const token = new Headers(init?.headers).get("Authorization")?.replace("Bearer ", "") ?? "";
    used.push(token);
    return token === renewed
      ? Response.json({ plan_type: "plus", rate_limit: { primary_window: { used_percent: 12 } } })
      : new Response("{}", { status: 401 });
  }) as typeof fetch;
  const renewSignIn = vi.fn<RenewSignIn>(async () => {
    await auth(renewed);
    return "renewed";
  });
  const lookup = { home, env: {} };
  const registry = new UsageSourceRegistry(
    Date.now,
    300_000,
    pino({ level: "silent" }),
    undefined,
    undefined,
    undefined,
    renewSignIn,
  );
  registry.register({
    id: "codex",
    label: "Codex",
    discover: (scope) => discoverCodex(scope, lookup),
    fetch: (value) => fetchCodexUsage(codexInputSchema.parse(value), fetchApi, lookup),
  });

  const [entry] = await registry.listReports();

  expect(renewSignIn).toHaveBeenCalledWith("codex", "expired");
  expect(used).toEqual([renewed]);
  expect(entry?.report).toMatchObject({ status: "available" });
});

test("a vendor that turns a login away with no tool to renew it asks to sign in to that agent", async () => {
  const registry = new UsageSourceRegistry(
    Date.now,
    300_000,
    pino({ level: "silent" }),
    undefined,
    undefined,
    undefined,
    async () => null,
  );
  registry.register({
    id: "grok",
    label: "Grok",
    discover: async () => [{ key: "grok", input: {} }],
    fetch: async () => ({ status: "unavailable", problem: { kind: "rejected", status: 401 } }),
  });

  const [entry] = await registry.listReports();

  expect(entry?.report).toEqual({
    status: "unavailable",
    problem: { kind: "rejected", status: 401, signIn: "grok" },
  });
});
