import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import pino from "pino";
import { afterEach, describe, expect, test } from "vitest";
import { CHECKS_FAILED_LABEL, CHECKS_LABEL } from "@ganger/protocol/board";
import { CHECKS_RESULTS_LABEL } from "@ganger/protocol/job-review";
import {
  buildFixPrompt,
  enabledChecks,
  JobChecks,
  MAX_FIX_ROUNDS,
  readPassedCount,
  runCheckInShell,
  type CheckRunResult,
} from "./job-checks.js";

const logger = pino({ level: "silent" });

function harness(results: Record<string, CheckRunResult>) {
  const labels: Array<Record<string, string>> = [];
  const prompts: string[] = [];
  const ran: string[] = [];
  const checks = new JobChecks({
    logger,
    readChecks: async () => [
      { name: "Tests", command: "npm test", enabled: true },
      { name: "Types", command: "npm run typecheck" },
      { name: "Build", command: "npm run build", enabled: false },
    ],
    runCommand: async ({ command }) => {
      ran.push(command);
      return results[command] ?? { exitCode: 0, output: "" };
    },
    setLabels: async (_agentId, next) => {
      labels.push(next);
    },
    sendToAgent: async (_agentId, prompt) => {
      prompts.push(prompt);
    },
  });
  return { checks, labels, prompts, ran };
}

describe("enabledChecks", () => {
  test("keeps checks that are on and have a command", () => {
    expect(
      enabledChecks([
        { name: "A", command: "a" },
        { name: "B", command: "b", enabled: false },
        { name: "C", command: "  " },
      ]).map((check) => check.name),
    ).toEqual(["A"]);
  });
});

describe("JobChecks", () => {
  test("runs every enabled check and lets a passing job reach Review", async () => {
    const { checks, labels, ran, prompts } = harness({
      "npm test": { exitCode: 0, output: " Tests  118 passed (118)" },
    });
    expect(await checks.runAfterTurn({ id: "a1", cwd: "/p" })).toBe("passed");
    expect(ran).toEqual(["npm test", "npm run typecheck"]);
    expect(labels).toEqual([
      {
        [CHECKS_LABEL]: "running",
        [CHECKS_FAILED_LABEL]: "",
        [CHECKS_RESULTS_LABEL]: JSON.stringify([
          { name: "Tests", state: "running" },
          { name: "Types", state: "running" },
        ]),
      },
      {
        [CHECKS_LABEL]: "passed",
        [CHECKS_RESULTS_LABEL]: JSON.stringify([
          { name: "Tests", state: "passed", passed: 118 },
          { name: "Types", state: "passed" },
        ]),
      },
    ]);
    expect(prompts).toEqual([]);
  });

  test("sends a failure back to the agent, then gives up and asks for the user", async () => {
    const { checks, labels, prompts, ran } = harness({
      "npm test": { exitCode: 1, output: "1 failing: login waits forever" },
    });
    for (let round = 1; round <= MAX_FIX_ROUNDS; round += 1) {
      expect(await checks.runAfterTurn({ id: "a1", cwd: "/p" })).toBe("fixing");
    }
    expect(await checks.runAfterTurn({ id: "a1", cwd: "/p" })).toBe("failed");
    expect(prompts).toHaveLength(MAX_FIX_ROUNDS);
    expect(prompts[0]).toContain("login waits forever");
    expect(ran.every((command) => command === "npm test")).toBe(true);
    expect(labels.at(-1)).toEqual({
      [CHECKS_LABEL]: "failed",
      [CHECKS_FAILED_LABEL]: "Tests",
      [CHECKS_RESULTS_LABEL]: JSON.stringify([{ name: "Tests", state: "failed" }]),
    });
  });

  test("says when the project has no checks, so the job can go on to its reviewer", async () => {
    const checks = new JobChecks({
      logger,
      readChecks: async () => [{ name: "Build", command: "npm run build", enabled: false }],
      runCommand: async () => ({ exitCode: 0, output: "" }),
      setLabels: async () => undefined,
      sendToAgent: async () => undefined,
    });
    expect(await checks.runAfterTurn({ id: "a1", cwd: "/p" })).toBe("none");
  });
});

describe("readPassedCount", () => {
  test("reads the last count a test runner printed", () => {
    expect(readPassedCount(" Test Files  3 passed (3)\n      Tests  41 passed (41)")).toBe(41);
    expect(readPassedCount("12 tests passed")).toBe(12);
    expect(readPassedCount("All good")).toBeNull();
  });
});

describe("buildFixPrompt", () => {
  test("names the check and keeps the end of a long output", () => {
    const prompt = buildFixPrompt({
      check: { name: "Lint", command: "npm run lint" },
      result: { exitCode: 2, output: `${"x".repeat(10_000)}\nthe last line` },
    });
    expect(prompt).toContain('"Lint" (`npm run lint`) exited with 2');
    expect(prompt).toContain("the last line");
    expect(prompt.length).toBeLessThan(5_000);
  });
});

describe("runCheckInShell", () => {
  let dir: string;
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test("runs the command in the folder and reports its exit code and output", async () => {
    dir = mkdtempSync(path.join(tmpdir(), "job-checks-"));
    const ok = await runCheckInShell({
      command: "pwd && echo fine",
      cwd: dir,
      signal: new AbortController().signal,
    });
    expect(ok.exitCode).toBe(0);
    expect(ok.output).toContain(path.basename(dir));
    const failed = await runCheckInShell({
      command: "echo broken >&2; exit 3",
      cwd: dir,
      signal: new AbortController().signal,
    });
    expect(failed).toEqual({ exitCode: 3, output: "broken\n" });
  });
});
