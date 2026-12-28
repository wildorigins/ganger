import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { findTerminalWithSession } from "./live-sessions.js";

let configDir: string;

beforeEach(async () => {
  configDir = await mkdtemp(path.join(os.tmpdir(), "live-sessions-"));
});
afterEach(() => rm(configDir, { recursive: true, force: true }));

async function record(name: string, session: Record<string, unknown>) {
  await mkdir(path.join(configDir, "sessions"), { recursive: true });
  await writeFile(path.join(configDir, "sessions", `${name}.json`), JSON.stringify(session));
}

test("finds the terminal that has the session open", async () => {
  await record("other", { pid: process.pid, sessionId: "s2", entrypoint: "cli" });
  await record("mine", { pid: process.pid, sessionId: "s1", entrypoint: "cli" });
  expect(await findTerminalWithSession({ configDir, sessionId: "s1" })).toBe(process.pid);
});

test("passes over Ganger's own processes and ones that have gone", async () => {
  await record("sdk", { pid: process.pid, sessionId: "s1", entrypoint: "sdk-cli" });
  await record("gone", { pid: 2 ** 30, sessionId: "s1", entrypoint: "cli" });
  if (process.platform === "linux") {
    await record("reused", {
      pid: process.pid,
      sessionId: "s1",
      entrypoint: "cli",
      procStart: "1",
    });
  }
  await record("broken", { sessionId: "s1" });
  expect(await findTerminalWithSession({ configDir, sessionId: "s1" })).toBeNull();
});

test("has nothing to find before Claude Code has run", async () => {
  expect(await findTerminalWithSession({ configDir, sessionId: "s1" })).toBeNull();
});
