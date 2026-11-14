import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import { CLAUDE_CODE_CLIENT_ID, refreshClaudeSignIn } from "./oauth-refresh.js";

// A stand-in for Anthropic's token endpoint.
let tokenUrl = "";
let reply: { status: number; body: unknown } = { status: 200, body: {} };
const requests: Array<{ path: string; contentType?: string; body: Record<string, unknown> }> = [];
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (chunk: Buffer) => (body += chunk.toString()));
  req.on("end", () => {
    requests.push({
      path: req.url ?? "",
      contentType: req.headers["content-type"],
      body: JSON.parse(body || "{}"),
    });
    res.writeHead(reply.status, { "content-type": "application/json" });
    res.end(JSON.stringify(reply.body));
  });
});

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  tokenUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/oauth/token`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

const dirs: string[] = [];
afterEach(async () => {
  requests.length = 0;
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const EXPIRED = {
  accessToken: "sk-ant-oat01-old",
  refreshToken: "sk-ant-ort01-old",
  expiresAt: 1,
  scopes: ["user:inference", "user:profile", "user:privacy_consents:write"],
  subscriptionType: "max",
  subscriptionTypeSource: "sign_in",
  rateLimitTier: "default_claude_max_20x",
};

async function configDir(oauth: Record<string, unknown> = EXPIRED) {
  const home = await mkdtemp(path.join(tmpdir(), "ganger-claude-refresh-"));
  dirs.push(home);
  const dir = path.join(home, ".claude");
  await mkdir(dir);
  const file = path.join(dir, ".credentials.json");
  await writeFile(file, JSON.stringify({ claudeAiOauth: oauth, mcpOAuth: { keep: true } }), {
    mode: 0o600,
  });
  const read = async () => JSON.parse(await readFile(file, "utf8"));
  return { home, dir, file, read };
}

const RENEWED = {
  access_token: "sk-ant-oat01-new",
  refresh_token: "sk-ant-ort01-rotated",
  expires_in: 28_800,
  refresh_token_expires_in: 2_592_000,
  scope: "user:profile user:inference user:sessions:claude_code",
};

test("renews the way Claude Code does and saves the rotated token in one write", async () => {
  reply = { status: 200, body: RENEWED };
  const { dir, file, home, read } = await configDir();

  expect(await refreshClaudeSignIn({ configDir: dir, tokenUrl, now: () => 1_000_000 })).toBe(
    "renewed",
  );

  expect(requests).toEqual([
    {
      path: "/v1/oauth/token",
      contentType: "application/json",
      body: {
        grant_type: "refresh_token",
        refresh_token: "sk-ant-ort01-old",
        client_id: CLAUDE_CODE_CLIENT_ID,
        scope:
          "user:profile user:inference user:sessions:claude_code user:mcp_servers user:file_upload user:plugins",
      },
    },
  ]);
  expect(await read()).toEqual({
    claudeAiOauth: {
      ...EXPIRED,
      accessToken: "sk-ant-oat01-new",
      refreshToken: "sk-ant-ort01-rotated",
      expiresAt: 1_000_000 + 28_800_000,
      refreshTokenExpiresAt: 1_000_000 + 2_592_000_000,
      scopes: ["user:profile", "user:inference", "user:sessions:claude_code"],
    },
    mcpOAuth: { keep: true },
  });
  expect((await stat(file)).mode & 0o777).toBe(0o600);
  // Both locks and the owner record are gone, and no temporary file is left behind.
  const { readdir } = await import("node:fs/promises");
  expect((await readdir(dir)).sort()).toEqual([".credentials.json"]);
  expect((await readdir(home)).sort()).toEqual([".claude"]);
});

test("a refused refresh token empties the stored tokens, as Claude Code does", async () => {
  reply = {
    status: 400,
    body: { error: "invalid_grant", error_description: "Refresh token revoked" },
  };
  const { dir, read } = await configDir();

  expect(await refreshClaudeSignIn({ configDir: dir, tokenUrl })).toBe("signed_out");
  expect((await read()).claudeAiOauth).toEqual({
    ...EXPIRED,
    accessToken: "",
    refreshToken: "",
    expiresAt: 0,
  });
  // Nothing to renew any more, and nothing is sent.
  requests.length = 0;
  expect(await refreshClaudeSignIn({ configDir: dir, tokenUrl })).toBe("signed_out");
  expect(requests).toEqual([]);
});

test("a token endpoint that fails leaves the sign-in as it was", async () => {
  reply = { status: 503, body: { error: "overloaded" } };
  const { dir, read } = await configDir();

  expect(await refreshClaudeSignIn({ configDir: dir, tokenUrl })).toBe("failed");
  expect((await read()).claudeAiOauth).toEqual(EXPIRED);
});

test("waits for a Claude Code that is renewing, and keeps the token it saved", async () => {
  reply = { status: 200, body: RENEWED };
  const { dir, file } = await configDir();
  const lock = path.join(dir, ".oauth_refresh.lock");
  await mkdir(lock);

  const result = await refreshClaudeSignIn({
    configDir: dir,
    tokenUrl,
    lockAttempts: 3,
    // Meanwhile, the Claude Code holding the lock finishes and saves its own renewal.
    lockRetryMs: () => {
      void writeFile(
        file,
        JSON.stringify({
          claudeAiOauth: { ...EXPIRED, accessToken: "by-claude-code", expiresAt: Date.now() + 1e6 },
        }),
      ).then(() => rm(lock, { recursive: true }));
      return 50;
    },
  });

  expect(result).toBe("renewed");
  expect(requests).toEqual([]);
  expect(JSON.parse(await readFile(file, "utf8")).claudeAiOauth.accessToken).toBe("by-claude-code");
});

test("never takes a lock that is still being kept, and gives up after a few tries", async () => {
  reply = { status: 200, body: RENEWED };
  const { dir, read } = await configDir();
  const lock = path.join(dir, ".oauth_refresh.lock");
  await mkdir(lock);

  expect(
    await refreshClaudeSignIn({ configDir: dir, tokenUrl, lockAttempts: 2, lockRetryMs: () => 10 }),
  ).toBe("failed");
  expect(requests).toEqual([]);
  expect((await stat(lock)).isDirectory()).toBe(true);
  expect((await read()).claudeAiOauth).toEqual(EXPIRED);
});

test("takes over a lock left by a Claude Code that stopped half way", async () => {
  reply = { status: 200, body: RENEWED };
  const { dir, read } = await configDir();
  const lock = path.join(dir, ".oauth_refresh.lock");
  await mkdir(lock);
  const minutesAgo = new Date(Date.now() - 120_000);
  await utimes(lock, minutesAgo, minutesAgo);

  expect(await refreshClaudeSignIn({ configDir: dir, tokenUrl })).toBe("renewed");
  expect((await read()).claudeAiOauth.refreshToken).toBe("sk-ant-ort01-rotated");
});

test("leaves the older lock beside the config folder to Claude Code too", async () => {
  reply = { status: 200, body: RENEWED };
  const { dir, home, read } = await configDir();
  await mkdir(path.join(home, ".claude.lock"));

  expect(
    await refreshClaudeSignIn({ configDir: dir, tokenUrl, lockAttempts: 1, lockRetryMs: () => 0 }),
  ).toBe("failed");
  expect(requests).toEqual([]);
  expect((await read()).claudeAiOauth).toEqual(EXPIRED);
});
