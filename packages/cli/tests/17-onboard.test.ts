#!/usr/bin/env npx tsx

import assert from "node:assert";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { $ } from "zx";
import { runLocalGanger } from "./helpers/local-cli.ts";
import { getAvailablePort } from "./helpers/network.ts";

$.verbose = false;

console.log("=== Onboarding Command ===\n");

const gangerHome = await mkdtemp(join(tmpdir(), "ganger-onboard-home-"));
const port = await getAvailablePort();

try {
  const configured = await runLocalGanger([
    "daemon",
    "config",
    "set",
    "daemon.listen",
    `127.0.0.1:${port}`,
    "--home",
    gangerHome,
  ]);
  assert.strictEqual(configured.exitCode, 0, configured.stderr);

  console.log("Test 1: `ganger` runs blocking onboarding and keeps the daemon on this PC");
  const onboard = await $`GANGER_HOME=${gangerHome} GANGER_PAIRING_QR=0 npx ganger`.nothrow();

  assert.strictEqual(
    onboard.exitCode,
    0,
    `onboard should succeed:\nstdout:\n${onboard.stdout}\nstderr:\n${onboard.stderr}`,
  );
  assert(!onboard.stdout.includes("Scan to pair"), "onboard output should not include scan header");
  assert(!onboard.stdout.includes("#offer="), "onboard output should not include a pairing offer");
  assert(
    onboard.stdout.includes("Only this PC can reach the daemon"),
    "onboard output should explain how to open the home network",
  );
  assert(
    onboard.stdout.includes("CLI quick reference"),
    "onboard output should include CLI quick reference",
  );
  assert(onboard.stdout.includes("ganger --help"), "onboard output should include --help shortcut");
  assert(onboard.stdout.includes("ganger ls"), "onboard output should include ls shortcut");
  assert(
    onboard.stdout.includes(`ganger run --home ${JSON.stringify(gangerHome)} "your prompt"`),
    "onboard output should include a run shortcut for the selected home",
  );
  assert(onboard.stdout.includes("ganger status"), "onboard output should include status shortcut");
  assert(
    onboard.stdout.includes(join(gangerHome, "daemon.log")),
    "onboard output should include daemon log path",
  );

  const status =
    await $`GANGER_HOME=${gangerHome} npx ganger daemon status --home ${gangerHome}`.nothrow();
  assert.strictEqual(status.exitCode, 0, `daemon status should succeed: ${status.stderr}`);
  assert(status.stdout.includes("running"), "daemon should be running when onboarding exits");
  console.log("✓ onboarding keeps the daemon on this PC and waits for readiness\n");

  console.log("Test 3: non-interactive onboarding persists voice disabled config");
  const configRaw = await readFile(join(gangerHome, "config.json"), "utf-8");
  const config = JSON.parse(configRaw) as {
    features?: {
      dictation?: { enabled?: boolean };
      voiceMode?: { enabled?: boolean };
    };
  };

  assert.strictEqual(
    config.features?.dictation?.enabled,
    false,
    "dictation.enabled should be false",
  );
  assert.strictEqual(
    config.features?.voiceMode?.enabled,
    false,
    "voiceMode.enabled should be false",
  );
  const daemonLog = await readFile(join(gangerHome, "daemon.log"), "utf-8");
  assert(
    !daemonLog.includes("Ensuring local speech models"),
    "daemon should not attempt local speech model setup when voice is disabled",
  );
  console.log("✓ non-interactive run persisted voice disabled choices\n");
} finally {
  await $`GANGER_HOME=${gangerHome} npx ganger daemon stop --home ${gangerHome} --force`.nothrow();
  await rm(gangerHome, { recursive: true, force: true });
}

console.log("=== Onboarding tests passed ===");
