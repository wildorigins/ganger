import { open, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { LIVE_OUTPUT_TAIL } from "../live-command-output.js";
import { claudeProjectFolder } from "./project-dir.js";

const READ_EVERY_MS = 400;
/** Output is mostly one byte a character, and a little more is read so the tail can be cut whole. */
const READ_BYTES = LIVE_OUTPUT_TAIL * 2;

/**
 * Where Claude Code writes what a command prints while it runs. Its messages only carry the output
 * once the command has finished. The folder is its own and undocumented, so a version that moves it
 * costs the live line and nothing else.
 */
export function commandOutputFiles(input: {
  cwd: string;
  sessionId: string;
  taskId: string;
  env: NodeJS.ProcessEnv;
}): string[] {
  const { cwd, sessionId, taskId, env } = input;
  const uid = process.getuid?.();
  const folder = uid === undefined ? "claude" : `claude-${uid}`;
  const roots = [env.CLAUDE_CODE_TMPDIR, env.TMPDIR, os.tmpdir(), "/tmp"].filter(
    (root): root is string => Boolean(root),
  );
  return [...new Set(roots)].map((root) =>
    path.join(root, folder, claudeProjectFolder(cwd), sessionId, "tasks", `${taskId}.output`),
  );
}

async function readEnd(file: string, size: number): Promise<string> {
  const handle = await open(file, "r");
  try {
    const start = Math.max(0, size - READ_BYTES);
    const { buffer, bytesRead } = await handle.read({
      buffer: Buffer.alloc(size - start),
      position: start,
    });
    return buffer.toString("utf8", 0, bytesRead);
  } finally {
    await handle.close();
  }
}

/** Reads the output of Claude Code's running commands and passes on each change. */
export class ClaudeCommandOutput {
  private readonly watched = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly options: {
      cwd: string;
      env: NodeJS.ProcessEnv;
      onOutput: (toolUseId: string, output: string) => void;
    },
  ) {}

  observe(message: SDKMessage): void {
    if (message.type !== "system") return;
    if (message.subtype === "task_notification") {
      this.stop(message.task_id);
      return;
    }
    if (message.subtype !== "task_started" || message.task_type !== "local_bash") return;
    // A background command's call has already finished, so there is no running line to show it on.
    if (message.is_backgrounded || !message.tool_use_id || !message.session_id) return;
    this.watch(message.task_id, message.tool_use_id, message.session_id);
  }

  clear(): void {
    for (const taskId of this.watched.keys()) this.stop(taskId);
  }

  private stop(taskId: string): void {
    clearInterval(this.watched.get(taskId));
    this.watched.delete(taskId);
  }

  private watch(taskId: string, toolUseId: string, sessionId: string): void {
    this.stop(taskId);
    const { cwd, env, onOutput } = this.options;
    const files = commandOutputFiles({ cwd, env, sessionId, taskId });
    let shown = 0;
    let reading = false;
    const read = async () => {
      for (const file of files) {
        const size = await stat(file).then(
          (found) => found.size,
          () => null,
        );
        if (size === null) continue;
        if (size === 0 || size === shown) return;
        shown = size;
        const output = await readEnd(file, size);
        if (this.watched.get(taskId) === timer) onOutput(toolUseId, output);
        return;
      }
    };
    const check = () => {
      if (reading) return;
      reading = true;
      void read()
        .catch(() => undefined)
        .finally(() => {
          reading = false;
        });
    };
    const timer = setInterval(check, READ_EVERY_MS);
    timer.unref();
    this.watched.set(taskId, timer);
    check();
  }
}
