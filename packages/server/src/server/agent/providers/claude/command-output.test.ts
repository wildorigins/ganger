import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { afterEach, expect, test, vi } from "vitest";
import { LIVE_OUTPUT_TAIL, outputTail } from "../live-command-output.js";
import { ClaudeCommandOutput, commandOutputFiles } from "./command-output.js";

const watchers: ClaudeCommandOutput[] = [];
afterEach(() => {
  for (const watcher of watchers.splice(0)) watcher.clear();
});

function setUp() {
  const root = mkdtempSync(path.join(os.tmpdir(), "ganger-command-output-"));
  const env = { CLAUDE_CODE_TMPDIR: root };
  const [file] = commandOutputFiles({ cwd: root, sessionId: "s1", taskId: "b1", env });
  mkdirSync(path.dirname(file), { recursive: true });
  const onOutput = vi.fn<(toolUseId: string, output: string) => void>();
  const watcher = new ClaudeCommandOutput({ cwd: root, env, onOutput });
  watchers.push(watcher);
  const system = (fields: object) =>
    watcher.observe({ type: "system", session_id: "s1", task_id: "b1", ...fields } as SDKMessage);
  return { file, onOutput, system };
}

test("passes on what a command has printed until it is done", async () => {
  const { file, onOutput, system } = setUp();
  system({ subtype: "task_started", task_type: "local_bash", tool_use_id: "toolu_1" });
  writeFileSync(file, "one\n");
  await vi.waitFor(() => expect(onOutput).toHaveBeenLastCalledWith("toolu_1", "one\n"), 3000);
  writeFileSync(file, "one\ntwo\n");
  await vi.waitFor(() => expect(onOutput).toHaveBeenLastCalledWith("toolu_1", "one\ntwo\n"), 3000);
  expect(onOutput).toHaveBeenCalledTimes(2);

  system({ subtype: "task_notification", status: "completed" });
  writeFileSync(file, "one\ntwo\nthree\n");
  await new Promise((resolve) => setTimeout(resolve, 900));
  expect(onOutput).toHaveBeenCalledTimes(2);
});

test("leaves helpers, background commands and tasks of no known session alone", async () => {
  const { file, onOutput, system } = setUp();
  writeFileSync(file, "one\n");
  system({ subtype: "task_started", task_type: "local_agent", tool_use_id: "toolu_1" });
  const bash = { subtype: "task_started", task_type: "local_bash", tool_use_id: "toolu_1" };
  system({ ...bash, is_backgrounded: true });
  system({ ...bash, session_id: undefined });
  await new Promise((resolve) => setTimeout(resolve, 900));
  expect(onOutput).not.toHaveBeenCalled();
});

test("keeps the end of a long output from the start of a line", () => {
  const long = Array.from({ length: 2000 }, (_, index) => `line ${index}`).join("\n");
  const tail = outputTail(long);
  expect(tail.length).toBeLessThanOrEqual(LIVE_OUTPUT_TAIL);
  expect(tail).toMatch(/^line \d+\n/);
  expect(tail.endsWith("line 1999")).toBe(true);
});
