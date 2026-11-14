import { randomBytes } from "node:crypto";
import {
  chmod,
  mkdir,
  readFile,
  readlink,
  realpath,
  rename,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { hostname } from "node:os";
import path from "node:path";
import type { SignInRenewal } from "../../sign-in-renewal.js";

/**
 * Renews Claude Code's stored sign-in the way Claude Code itself does (checked against
 * Claude Code 2.1.325), so the two never undo each other's refresh-token rotation:
 *
 * - the same token endpoint, client id, scopes and request body;
 * - under the same two locks (`<config>/.oauth_refresh.lock` and the older `<config>.lock`),
 *   proper-lockfile style directories that go stale after a minute without an update, the same
 *   owner record beside them, so a Claude Code that starts meanwhile waits for Ganger, and a
 *   Ganger that stopped half way is taken over;
 * - reading the file again once the locks are held, so a token another Claude Code renewed in
 *   the meantime is kept rather than renewed twice;
 * - writing the whole file again in one rename with mode 600, keeping every other field;
 * - emptying the tokens when Anthropic refuses the refresh token, as Claude Code does, so every
 *   reader sees the same signed-out state.
 *
 * Claude Code's `auth status` renews only under some of Anthropic's feature flags, so it cannot
 * be relied on to do this.
 */

export const CLAUDE_TOKEN_URL = "https://platform.claude.com/v1/oauth/token";
export const CLAUDE_CODE_CLIENT_ID = "9d1c250a-e61b-44d9-88ed-5944d1962f5e";
// What Claude Code asks for on every refresh, whatever the stored token was granted.
const CLAUDE_CODE_REFRESH_SCOPES = [
  "user:profile",
  "user:inference",
  "user:sessions:claude_code",
  "user:mcp_servers",
  "user:file_upload",
  "user:plugins",
];

const LOCK_STALE_MS = 60_000;
const LOCK_UPDATE_MS = 5_000;
const OWNER_RECORD = ".oauth_refresh.lock.owner";

export interface ClaudeRefreshOptions {
  /** CLAUDE_CONFIG_DIR, or ~/.claude. */
  configDir: string;
  fetchApi?: typeof fetch;
  tokenUrl?: string;
  now?: () => number;
  /** How often to try for a lock another process holds, about a second and a half apart. */
  lockAttempts?: number;
  lockRetryMs?: () => number;
}

interface StoredOauth {
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: number;
  [key: string]: unknown;
}

type CredentialsFile = { claudeAiOauth?: StoredOauth } & Record<string, unknown>;

export async function refreshClaudeSignIn(options: ClaudeRefreshOptions): Promise<SignInRenewal> {
  const credentialsPath = path.join(options.configDir, ".credentials.json");
  const oauth = (await readCredentials(credentialsPath))?.claudeAiOauth;
  if (!oauth?.refreshToken) return oauth?.accessToken === "" ? "signed_out" : "failed";

  const locks = await acquireLocks(options);
  if (!locks) return "failed";
  try {
    return await renewHeld(options, credentialsPath, oauth.accessToken);
  } finally {
    await locks.release();
  }
}

/** The renewal itself, once both locks are held. */
async function renewHeld(
  options: ClaudeRefreshOptions,
  credentialsPath: string,
  seenAccessToken: string | undefined,
): Promise<SignInRenewal> {
  const now = options.now ?? Date.now;
  const current = await readCredentials(credentialsPath);
  const held = current?.claudeAiOauth;
  if (!current || !held?.refreshToken) return held?.accessToken === "" ? "signed_out" : "failed";
  // Another Claude Code renewed it while Ganger waited for the locks.
  if (held.accessToken !== seenAccessToken && (held.expiresAt ?? 0) > now()) return "renewed";

  const response = await (options.fetchApi ?? fetch)(options.tokenUrl ?? CLAUDE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      grant_type: "refresh_token",
      refresh_token: held.refreshToken,
      client_id: CLAUDE_CODE_CLIENT_ID,
      scope: CLAUDE_CODE_REFRESH_SCOPES.join(" "),
    }),
    signal: AbortSignal.timeout(30_000),
  }).catch(() => null);
  if (!response) return "failed";
  const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok) {
    if (!isRefusedRefreshToken(response.status, body)) return "failed";
    await writeCredentials(credentialsPath, {
      ...current,
      claudeAiOauth: { ...held, accessToken: "", refreshToken: "", expiresAt: 0 },
    });
    return "signed_out";
  }
  const renewed = renewedOauth(held, body, now());
  if (!renewed) return "failed";
  await writeCredentials(credentialsPath, { ...current, claudeAiOauth: renewed });
  return "renewed";
}

/** The stored sign-in after a renewal, as Claude Code saves it; null for a reply it would refuse. */
function renewedOauth(
  held: StoredOauth,
  body: Record<string, unknown> | null,
  now: number,
): StoredOauth | null {
  const accessToken = body?.access_token;
  const expiresIn = body?.expires_in;
  if (typeof accessToken !== "string" || !accessToken || typeof expiresIn !== "number") return null;
  const renewed: StoredOauth = {
    ...held,
    accessToken,
    refreshToken: typeof body?.refresh_token === "string" ? body.refresh_token : held.refreshToken,
    expiresAt: now + expiresIn * 1000,
  };
  if (typeof body?.refresh_token_expires_in === "number")
    renewed.refreshTokenExpiresAt = now + body.refresh_token_expires_in * 1000;
  if (typeof body?.scope === "string") renewed.scopes = body.scope.split(" ").filter(Boolean);
  return renewed;
}

// Claude Code treats invalid_grant as a refresh token that is gone for good.
function isRefusedRefreshToken(status: number, body: Record<string, unknown> | null): boolean {
  if (status !== 400 && status !== 401) return false;
  const error = body?.error;
  const code = typeof error === "string" ? error : (error as { type?: unknown } | undefined)?.type;
  return code === "invalid_grant";
}

async function readCredentials(file: string): Promise<CredentialsFile | null> {
  try {
    const parsed = JSON.parse(await readFile(file, "utf8")) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as CredentialsFile) : null;
  } catch {
    return null;
  }
}

async function writeCredentials(file: string, value: CredentialsFile): Promise<void> {
  const temporary = `${file}.ganger-${randomBytes(6).toString("hex")}`;
  try {
    await writeFile(temporary, JSON.stringify(value), { mode: 0o600 });
    await chmod(temporary, 0o600);
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

interface HeldLocks {
  release(): Promise<void>;
}

async function acquireLocks(options: ClaudeRefreshOptions): Promise<HeldLocks | null> {
  const lockPath = path.join(options.configDir, ".oauth_refresh.lock");
  const legacyPath = `${await realpath(options.configDir).catch(() => options.configDir)}.lock`;
  const attempts = options.lockAttempts ?? 5;
  const wait = options.lockRetryMs ?? (() => 1_000 + Math.random() * 1_000);
  for (let attempt = 1; attempt <= attempts; attempt++) {
    let releaseMain: (() => Promise<void>) | null = null;
    try {
      releaseMain = await lockDirectory(lockPath);
      let releaseLegacy: (() => Promise<void>) | null = null;
      try {
        releaseLegacy = await lockDirectory(legacyPath);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ELOCKED") throw error;
        // Claude Code goes ahead without the older lock when it cannot be made at all.
      }
      const owner = await writeOwnerRecord(options.configDir, lockPath, legacyPath, releaseLegacy);
      const main = releaseMain;
      return {
        release: async () => {
          if (owner) await removeOwnerRecord(options.configDir, owner);
          await releaseLegacy?.().catch(() => undefined);
          await main().catch(() => undefined);
        },
      };
    } catch (error) {
      await releaseMain?.().catch(() => undefined);
      if ((error as NodeJS.ErrnoException).code !== "ELOCKED") return null;
      if (attempt < attempts) await new Promise((resolve) => setTimeout(resolve, wait()));
    }
  }
  return null;
}

/**
 * proper-lockfile's scheme, which Claude Code uses: the lock is a directory, its holder touches
 * it every five seconds, and one not touched for a minute belongs to a holder that is gone.
 */
async function lockDirectory(lockPath: string): Promise<() => Promise<void>> {
  try {
    await mkdir(lockPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const info = await stat(lockPath).catch(() => null);
    if (info && Date.now() - info.mtimeMs <= LOCK_STALE_MS) throw lockedError(lockPath);
    await rm(lockPath, { recursive: true, force: true });
    try {
      await mkdir(lockPath);
    } catch (again) {
      if ((again as NodeJS.ErrnoException).code === "EEXIST") throw lockedError(lockPath);
      throw again;
    }
  }
  const touch = setInterval(() => {
    const at = new Date();
    void utimes(lockPath, at, at).catch(() => undefined);
  }, LOCK_UPDATE_MS);
  touch.unref();
  return async () => {
    clearInterval(touch);
    await rm(lockPath, { recursive: true, force: true });
  };
}

function lockedError(lockPath: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`Lock file is already being held: ${lockPath}`), {
    code: "ELOCKED",
  });
}

/** The record Claude Code reads to tell whether a lock's holder is still running. */
export async function lockOwnerIdentity(): Promise<{
  pid: number;
  procStart?: string;
  pidDomain: string;
  pidSpace: string;
}> {
  const namespace = await readlink("/proc/self/ns/pid").catch(() => "");
  const machineId = (await readFile("/etc/machine-id", "utf8").catch(() => "")).trim();
  const procStat = await readFile(`/proc/${process.pid}/stat`, "utf8").catch(() => "");
  // Field 22, counted after the command name, which may itself hold spaces.
  const procStart = procStat.slice(procStat.lastIndexOf(")") + 2).split(" ")[19];
  return {
    pid: process.pid,
    ...(procStart ? { procStart } : {}),
    pidDomain: process.platform === "linux" ? `linux:${machineId}:${namespace}` : "linux",
    pidSpace: `${hostname()}${namespace ? `#${namespace}` : ""}`,
  };
}

async function writeOwnerRecord(
  configDir: string,
  lockPath: string,
  legacyPath: string,
  legacyHeld: unknown,
): Promise<number | null> {
  try {
    const { birthtimeMs } = await stat(lockPath);
    const legacy = legacyHeld ? await stat(legacyPath).catch(() => null) : null;
    const record = {
      ...(await lockOwnerIdentity()),
      lockBirthtimeMs: birthtimeMs,
      ...(legacy && legacy.birthtimeMs > 0 ? { legacyLockBirthtimeMs: legacy.birthtimeMs } : {}),
    };
    await writeFile(path.join(configDir, OWNER_RECORD), JSON.stringify(record), { mode: 0o660 });
    return birthtimeMs;
  } catch {
    return null;
  }
}

async function removeOwnerRecord(configDir: string, lockBirthtimeMs: number): Promise<void> {
  const file = path.join(configDir, OWNER_RECORD);
  try {
    const record = JSON.parse(await readFile(file, "utf8")) as {
      pid?: number;
      lockBirthtimeMs?: number;
    };
    if (record.pid === process.pid && record.lockBirthtimeMs === lockBirthtimeMs)
      await rm(file, { force: true });
  } catch {
    // Already gone, or another holder's now.
  }
}
