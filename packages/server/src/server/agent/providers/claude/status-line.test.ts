import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { readClaudeTerminalSettings } from "./settings.js";
import { runStatusLine, type StatusLineInput } from "./status-line.js";

describe("the user's status line", () => {
  let root: string;
  let input: StatusLineInput;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "status-line-"));
    input = {
      sessionId: "s1",
      transcriptPath: null,
      cwd: root,
      model: { id: "claude-opus-5-6", label: "Opus 5.6" },
      effort: "high",
      outputStyle: null,
      usage: { contextWindowUsedTokens: 50_000, contextWindowMaxTokens: 200_000 },
    };
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  test("reads the session on its input and shows what it prints", async () => {
    expect(JSON.parse(await runStatusLine("cat", input))).toMatchObject({
      model: { display_name: "Opus 5.6" },
      context_window: { used_percentage: 25 },
      effort: { level: "high" },
    });
    expect(await runStatusLine("cat > /dev/null; pwd", input)).toBe(await realpath(root));
  });

  test("shows nothing when it fails", async () => {
    expect(await runStatusLine("echo half; exit 3", input)).toBe("");
  });

  test("comes from the closest settings file and goes with the hooks", async () => {
    const configDir = path.join(root, "config");
    const project = path.join(root, ".claude");
    await Promise.all([mkdir(configDir), mkdir(project)]);
    const write = (file: string, settings: unknown) => writeFile(file, JSON.stringify(settings));
    const read = () => readClaudeTerminalSettings({ configDir, cwd: root });

    expect(await read()).toEqual({ statusLine: null, respondToBashCommands: true });
    await write(path.join(configDir, "settings.json"), {
      statusLine: { type: "command", command: "mine" },
      respondToBashCommands: false,
    });
    expect(await read()).toEqual({
      statusLine: { type: "command", command: "mine" },
      respondToBashCommands: false,
    });
    await write(path.join(project, "settings.local.json"), {
      statusLine: { type: "command", command: "here", refreshInterval: 5 },
    });
    expect((await read()).statusLine).toMatchObject({ command: "here", refreshInterval: 5 });
    await write(path.join(project, "settings.json"), { disableAllHooks: true });
    expect((await read()).statusLine).toBeNull();
  });
});
