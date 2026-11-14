import { execFile } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { lockOwnerIdentity, refreshClaudeSignIn } from "./providers/claude/oauth-refresh.js";
import { CodexAppServerAgentClient } from "./providers/codex-app-server-agent.js";

// The real Claude Code and Codex against a stand-in for each vendor's token endpoint. Every
// connection they make goes to the stand-in through a proxy, so nothing leaves this PC.

const execFileAsync = promisify(execFile);
const has = (command: string, args: string[]) =>
  execFileAsync(command, args).then(
    () => true,
    () => false,
  );
const hasOpenssl = await has("openssl", ["version"]);
const hasClaude = hasOpenssl && (await has("claude", ["--version"]));
const hasCodex = hasOpenssl && (await has("codex", ["--version"]));

interface Seen {
  host: string;
  path: string;
  body: string;
}

let root = "";
let proxyPort = 0;
let plainUrl = "";
let refuseRefresh = false;
let slowRefreshMs = 0;
const seen: Seen[] = [];
const servers: Array<http.Server | https.Server> = [];
const tunnels = new Set<net.Socket>();

function jwt(claims: Record<string, unknown>) {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part(claims)}.signature`;
}

const OPENAI_AUTH = { chatgpt_account_id: "acct", chatgpt_plan_type: "plus" };

function answer(request: Seen, response: http.ServerResponse) {
  const json = (status: number, body: unknown) => {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(body));
  };
  if (request.path.startsWith("/v1/oauth/token")) {
    if (refuseRefresh) return json(400, { error: "invalid_grant" });
    const send = () =>
      json(200, {
        access_token: `sk-ant-oat01-renewed-${seen.length}`,
        refresh_token: "sk-ant-ort01-rotated",
        expires_in: 28_800,
        scope: "user:inference user:profile",
      });
    if (slowRefreshMs > 0) setTimeout(send, slowRefreshMs);
    else send();
    return;
  }
  if (request.path.startsWith("/oauth/token")) {
    if (refuseRefresh) return json(400, { error: { code: "refresh_token_reused" } });
    const exp = Math.floor(Date.now() / 1000) + 864_000;
    return json(200, {
      id_token: jwt({ exp, email: "dan@example.com", "https://api.openai.com/auth": OPENAI_AUTH }),
      access_token: jwt({ exp, "https://api.openai.com/auth": OPENAI_AUTH, renewed: true }),
      refresh_token: "rt-rotated",
    });
  }
  return json(404, {});
}

function handler(req: http.IncomingMessage, res: http.ServerResponse) {
  let body = "";
  req.on("data", (chunk: Buffer) => (body += chunk.toString()));
  req.on("end", () => {
    const request = { host: req.headers.host ?? "", path: req.url ?? "", body };
    seen.push(request);
    answer(request, res);
  });
}

async function certificates(dir: string) {
  const run = (args: string[]) => execFileAsync("openssl", args, { cwd: dir });
  await run(
    ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "ca.key", "-out"].concat([
      "ca.crt",
      "-days",
      "1",
      "-subj",
      "/CN=ganger-test-ca",
    ]),
  );
  await run(
    ["req", "-newkey", "rsa:2048", "-nodes", "-keyout", "leaf.key", "-out", "leaf.csr"].concat([
      "-subj",
      "/CN=vendor.test",
    ]),
  );
  const names = ["platform.claude.com", "api.anthropic.com", "claude.ai", "auth.openai.com"]
    .concat(["chatgpt.com", "api.openai.com"])
    .map((name) => `DNS:${name}`);
  await writeFile(path.join(dir, "ext"), `subjectAltName=${names.join(",")}\n`);
  await run(
    ["x509", "-req", "-in", "leaf.csr", "-CA", "ca.crt", "-CAkey", "ca.key"].concat([
      "-CAcreateserial",
      "-out",
      "leaf.crt",
      "-days",
      "1",
      "-extfile",
      "ext",
    ]),
  );
}

const listen = (server: http.Server | https.Server) =>
  new Promise<number>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve((server.address() as net.AddressInfo).port)),
  );

beforeAll(async () => {
  if (!hasClaude && !hasCodex) return;
  root = await mkdtemp(path.join(tmpdir(), "ganger-sign-in-renewal-"));
  await certificates(root);
  const vendor = https.createServer(
    {
      key: await readFile(path.join(root, "leaf.key")),
      cert: await readFile(path.join(root, "leaf.crt")),
    },
    handler,
  );
  const vendorPort = await listen(vendor);
  // The same stand-in without TLS, for Ganger's own request.
  const plain = http.createServer(handler);
  plainUrl = `http://127.0.0.1:${await listen(plain)}/v1/oauth/token`;
  const proxy = http.createServer((_req, res) => res.writeHead(502).end());
  proxy.on("connect", (_req, socket: net.Socket) => {
    tunnels.add(socket);
    socket.on("close", () => tunnels.delete(socket));
    const upstream = net.connect(vendorPort, "127.0.0.1", () => {
      socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    upstream.on("error", () => socket.destroy());
    socket.on("error", () => upstream.destroy());
  });
  proxyPort = await listen(proxy);
  servers.push(vendor, plain, proxy);
});

afterAll(async () => {
  for (const socket of tunnels) socket.destroy();
  await Promise.all(
    servers.map(
      (server) =>
        new Promise<void>((resolve) => {
          server.closeAllConnections?.();
          server.close(() => resolve());
        }),
    ),
  );
  if (root) await rm(root, { recursive: true, force: true });
});

function vendorEnv(home: string) {
  return {
    ...process.env,
    HOME: home,
    HTTPS_PROXY: `http://127.0.0.1:${proxyPort}`,
    https_proxy: `http://127.0.0.1:${proxyPort}`,
    NODE_EXTRA_CA_CERTS: path.join(root, "ca.crt"),
    SSL_CERT_FILE: path.join(root, "ca.crt"),
    CODEX_CA_CERTIFICATE: path.join(root, "ca.crt"),
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  };
}

describe.skipIf(!hasClaude)("Ganger and Claude Code renew the same sign-in", () => {
  async function expiredClaudeHome() {
    const home = await mkdtemp(path.join(root, "claude-"));
    const configDir = path.join(home, ".claude");
    await mkdir(configDir, { recursive: true });
    const credentials = path.join(configDir, ".credentials.json");
    await writeFile(
      credentials,
      JSON.stringify({
        claudeAiOauth: {
          accessToken: "sk-ant-oat01-expired",
          refreshToken: "sk-ant-ort01-original",
          expiresAt: Date.now() - 5 * 3_600_000,
          scopes: ["user:inference", "user:profile"],
          subscriptionType: "max",
          rateLimitTier: "default_claude_max_20x",
        },
      }),
      { mode: 0o600 },
    );
    await writeFile(
      path.join(home, ".claude.json"),
      JSON.stringify({
        hasCompletedOnboarding: true,
        oauthAccount: { accountUuid: "a", emailAddress: "dan@example.com", organizationUuid: "o" },
      }),
    );
    const claude = (args: string[]) =>
      execFileAsync("claude", args, { env: vendorEnv(home), timeout: 30_000 });
    return { home, configDir, credentials, claude };
  }

  test("Claude Code takes the sign-in Ganger renewed as it is, without renewing it again", async () => {
    refuseRefresh = false;
    const { configDir, credentials, claude } = await expiredClaudeHome();

    expect(await refreshClaudeSignIn({ configDir, tokenUrl: plainUrl })).toBe("renewed");
    seen.length = 0;
    const status = JSON.parse((await claude(["auth", "status", "--json"])).stdout);

    expect(status).toMatchObject({ loggedIn: true, subscriptionType: "max" });
    expect(seen.some((request) => request.path.includes("oauth/token"))).toBe(false);
    const saved = JSON.parse(await readFile(credentials, "utf8")).claudeAiOauth;
    expect(saved.refreshToken).toBe("sk-ant-ort01-rotated");
  });

  test("Ganger waits while Claude Code renews, and keeps Claude Code's token", async () => {
    refuseRefresh = false;
    slowRefreshMs = 2_000;
    seen.length = 0;
    const { configDir, credentials, claude } = await expiredClaudeHome();
    try {
      const claudeRenewing = claude(["auth", "status", "--json"]);
      const owner = path.join(configDir, ".oauth_refresh.lock.owner");
      let record: Record<string, unknown> | null = null;
      for (let tries = 0; tries < 100 && !record; tries++) {
        record = await readFile(owner, "utf8").then(JSON.parse, () => null);
        if (!record) await new Promise((resolve) => setTimeout(resolve, 50));
      }
      // Ganger's owner record names this PC the way Claude Code's does.
      const ours = await lockOwnerIdentity();
      expect(record).toMatchObject({ pidDomain: ours.pidDomain, pidSpace: ours.pidSpace });

      const gangerRenewing = refreshClaudeSignIn({ configDir, tokenUrl: plainUrl });
      await claudeRenewing;
      expect(await gangerRenewing).toBe("renewed");
      const tokenRequests = seen.filter((request) => request.path.includes("oauth/token"));
      expect(tokenRequests).toHaveLength(1);
      expect(tokenRequests[0]?.host).toBe("platform.claude.com");
      const saved = JSON.parse(await readFile(credentials, "utf8")).claudeAiOauth;
      expect(saved.accessToken).toMatch(/^sk-ant-oat01-renewed-/);
    } finally {
      slowRefreshMs = 0;
    }
  });

  test("Claude Code reads the sign-in Ganger emptied as signed out", async () => {
    refuseRefresh = true;
    try {
      const { configDir, claude } = await expiredClaudeHome();
      expect(await refreshClaudeSignIn({ configDir, tokenUrl: plainUrl })).toBe("signed_out");
      // Signed out, `auth status` exits with an error and no longer names the plan.
      const status = await claude(["auth", "status", "--json"]).then(
        (result) => result.stdout,
        (error: { stdout?: string }) => error.stdout ?? "",
      );
      expect(JSON.parse(status)).toMatchObject({ loggedIn: false });
    } finally {
      refuseRefresh = false;
    }
  });
});

describe.skipIf(!hasCodex)("Codex renews its own sign-in", () => {
  async function expiredCodexHome() {
    const home = await mkdtemp(path.join(root, "codex-"));
    const codexHome = path.join(home, ".codex");
    await mkdir(codexHome, { recursive: true });
    const exp = Math.floor(Date.now() / 1000) - 3_600;
    const auth = path.join(codexHome, "auth.json");
    await writeFile(
      auth,
      JSON.stringify({
        OPENAI_API_KEY: null,
        tokens: {
          id_token: jwt({
            exp,
            email: "dan@example.com",
            "https://api.openai.com/auth": OPENAI_AUTH,
          }),
          access_token: jwt({ exp, "https://api.openai.com/auth": OPENAI_AUTH }),
          refresh_token: "rt-original",
          account_id: "acct",
        },
        last_refresh: "2026-11-01T00:00:00Z",
      }),
    );
    const env = vendorEnv(home);
    const client = new CodexAppServerAgentClient(pino({ level: "silent" }), {
      env: {
        HOME: env.HOME,
        HTTPS_PROXY: env.HTTPS_PROXY,
        SSL_CERT_FILE: env.SSL_CERT_FILE,
        CODEX_CA_CERTIFICATE: env.CODEX_CA_CERTIFICATE,
        CODEX_HOME: codexHome,
      },
    });
    return { auth, client };
  }

  test("an expired token is renewed at OpenAI's token endpoint and saved by Codex", async () => {
    refuseRefresh = false;
    seen.length = 0;
    const { auth, client } = await expiredCodexHome();

    expect(await client.renewSignIn("expired")).toBe("renewed");

    const refresh = seen.find((request) => request.path.startsWith("/oauth/token"));
    expect(refresh?.host).toBe("auth.openai.com");
    expect(JSON.parse(refresh?.body ?? "{}")).toMatchObject({
      grant_type: "refresh_token",
      refresh_token: "rt-original",
    });
    // No thread started and none of the plan used.
    expect(seen.some((request) => request.path.includes("/responses"))).toBe(false);
    expect(JSON.parse(await readFile(auth, "utf8")).tokens.refresh_token).toBe("rt-rotated");
  });

  test("a refused refresh token reads as signed out", async () => {
    refuseRefresh = true;
    try {
      const { client } = await expiredCodexHome();
      expect(await client.renewSignIn("expired")).toBe("signed_out");
    } finally {
      refuseRefresh = false;
    }
  });
});
