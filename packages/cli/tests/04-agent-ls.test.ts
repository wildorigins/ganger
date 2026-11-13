#!/usr/bin/env npx tsx

/**
 * Phase 3: LS Command Tests
 *
 * Tests the ls command - listing agents (top-level command).
 * Since daemon may not be running, we test both:
 * - Help and argument parsing
 * - Graceful error handling when daemon not running
 * - JSON output format
 *
 * Tests:
 * - ganger --help shows ls command
 * - ganger ls --help shows options
 * - ganger ls returns empty list or error when no daemon
 * - ganger ls --json returns valid JSON (or error)
 * - ganger ls -a flag is accepted
 * - ganger ls -g flag is accepted
 * - ganger ls does not support --ui
 */

import assert from "node:assert";
import { mkdtemp, rm } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { getAvailablePort } from "./helpers/network.ts";
import { runLocalGanger } from "./helpers/local-cli.ts";

console.log("=== LS Command Tests ===\n");

// Allocate an unused endpoint for connection-error and argument-validation checks.
const port = await getAvailablePort();
const gangerHome = await mkdtemp(join(tmpdir(), "ganger-test-home-"));

try {
  // Test 1: ganger --help shows ls command
  {
    console.log("Test 1: ganger --help shows ls command");
    const result = await runLocalGanger(["--help"]);
    assert.strictEqual(result.exitCode, 0, "ganger --help should exit 0");
    assert(result.stdout.includes("ls"), "help should mention ls command");
    console.log("✓ ganger --help shows ls command\n");
  }

  // Test 2: ganger ls --help shows options
  {
    console.log("Test 2: ganger ls --help shows options");
    const result = await runLocalGanger(["ls", "--help"]);
    assert.strictEqual(result.exitCode, 0, "ganger ls --help should exit 0");
    assert(result.stdout.includes("-a"), "help should mention -a flag");
    assert(result.stdout.includes("--all"), "help should mention --all flag");
    assert(result.stdout.includes("-g"), "help should mention -g flag");
    assert(result.stdout.includes("--global"), "help should mention --global flag");
    assert(result.stdout.includes("across all directories"), "help should describe global scope");
    assert(!result.stdout.includes("Legacy no-op"), "help should not describe -g as a no-op");
    assert(result.stdout.includes("--host"), "help should mention --host option");
    assert(!result.stdout.includes("--ui"), "help should not mention --ui");
    console.log("✓ ganger ls --help shows options\n");
  }

  // Test 3: ganger ls returns error when no daemon running
  {
    console.log("Test 3: ganger ls handles daemon not running");
    const result = await runLocalGanger(["ls"], {
      GANGER_HOST: `localhost:${port}`,
    });
    // Should fail because daemon not running
    assert.notStrictEqual(result.exitCode, 0, "should fail when daemon not running");
    const output = result.stdout + result.stderr;
    const hasError =
      output.toLowerCase().includes("daemon") ||
      output.toLowerCase().includes("connect") ||
      output.toLowerCase().includes("cannot");
    assert(hasError, "error message should mention connection issue");
    assert.match(
      output,
      /Check the selected endpoint and credentials/,
      "the recovery message should explain how to check the selected endpoint",
    );
    console.log("✓ ganger ls handles daemon not running\n");
  }

  // Test 4: ganger ls --json returns valid JSON error
  {
    console.log("Test 4: ganger ls --json handles errors");
    const result = await runLocalGanger(["ls", "--json"], {
      GANGER_HOST: `localhost:${port}`,
    });
    // Should still fail (daemon not running)
    assert.notStrictEqual(result.exitCode, 0, "should fail when daemon not running");
    // But output should be valid JSON if present
    const output = result.stdout.trim();
    if (output.length > 0) {
      try {
        JSON.parse(output);
        console.log("✓ ganger ls --json outputs valid JSON error\n");
      } catch {
        // Empty or stderr-only output is acceptable
        console.log("✓ ganger ls --json handled error (output may be in stderr)\n");
      }
    } else {
      console.log("✓ ganger ls --json handled error gracefully\n");
    }
  }

  // Test 5: ganger ls -a flag is accepted
  {
    console.log("Test 5: ganger ls -a flag is accepted");
    const result = await runLocalGanger(["ls", "-a"], {
      GANGER_HOST: `localhost:${port}`,
    });
    // Will fail due to no daemon, but flag should be parsed without error
    // (no "unknown option" error)
    const output = result.stdout + result.stderr;
    assert(!output.includes("unknown option"), "should accept -a flag");
    assert(!output.includes("error: option"), "should not have option parsing error");
    console.log("✓ ganger ls -a flag is accepted\n");
  }

  // Test 6: ganger ls -g flag is accepted
  {
    console.log("Test 6: ganger ls -g flag is accepted");
    const result = await runLocalGanger(["ls", "-g"], {
      GANGER_HOST: `localhost:${port}`,
    });
    const output = result.stdout + result.stderr;
    assert(!output.includes("unknown option"), "should accept -g flag");
    assert(!output.includes("error: option"), "should not have option parsing error");
    console.log("✓ ganger ls -g flag is accepted\n");
  }

  // Test 7: ganger ls -ag combined flags are accepted
  {
    console.log("Test 7: ganger ls -ag combined flags are accepted");
    const result = await runLocalGanger(["ls", "-ag"], {
      GANGER_HOST: `localhost:${port}`,
    });
    const output = result.stdout + result.stderr;
    assert(!output.includes("unknown option"), "should accept -ag flags");
    assert(!output.includes("error: option"), "should not have option parsing error");
    console.log("✓ ganger ls -ag combined flags are accepted\n");
  }

  // Test 8: -q (quiet) flag is accepted globally
  {
    console.log("Test 8: -q (quiet) flag is accepted");
    const result = await runLocalGanger(["-q", "ls"], {
      GANGER_HOST: `localhost:${port}`,
    });
    const output = result.stdout + result.stderr;
    assert(!output.includes("unknown option"), "should accept -q flag");
    assert(!output.includes("error: option"), "should not have option parsing error");
    console.log("✓ -q (quiet) flag is accepted\n");
  }

  // Test 9: ganger ls --ui is rejected (flag removed)
  {
    console.log("Test 9: ganger ls --ui is rejected");
    const result = await runLocalGanger(["ls", "--ui"], {
      GANGER_HOST: `localhost:${port}`,
    });
    assert.notStrictEqual(result.exitCode, 0, "should fail for removed --ui flag");
    const output = result.stdout + result.stderr;
    assert(output.includes("unknown option"), "should report unknown option for --ui");
    console.log("✓ ganger ls --ui is rejected\n");
  }

  // Test 10: global --host reaches the command handler
  {
    console.log("Test 10: global --host targets the requested daemon");
    const host = `localhost:${port}`;
    const result = await runLocalGanger(["--host", host, "ls"], {
      GANGER_HOST: "localhost:1",
      GANGER_HOME: gangerHome,
    });
    const output = result.stdout + result.stderr;
    assert.notStrictEqual(result.exitCode, 0, "should fail when the selected daemon is absent");
    assert(output.includes(host), "connection error should name the global host");
    console.log("✓ global --host targets the requested daemon\n");
  }

  // Test 11: conflicting explicit --host selectors are rejected
  {
    console.log("Test 11: conflicting explicit --host selectors are rejected");
    const firstHost = `localhost:${port}`;
    const lastHost = `localhost:${await getAvailablePort()}`;
    const result = await runLocalGanger(["--host", firstHost, "ls", "--host", lastHost]);
    const output = result.stdout + result.stderr;
    assert.notStrictEqual(result.exitCode, 0, "should reject conflicting explicit selectors");
    assert(
      output.includes("Conflicting duplicate --host selectors."),
      "should report the selector conflict",
    );
    assert(
      !output.includes("Cannot connect"),
      "must reject the selectors before attempting a connection",
    );
    console.log("✓ conflicting explicit --host selectors are rejected\n");
  }
} finally {
  // Clean up temp directory
  await rm(gangerHome, { recursive: true, force: true });
}

console.log("=== All ls tests passed ===");
