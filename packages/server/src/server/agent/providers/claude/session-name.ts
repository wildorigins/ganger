import { stat } from "node:fs/promises";
import path from "node:path";
import { forkSession, renameSession } from "@anthropic-ai/claude-agent-sdk";
import { claudeTranscriptPath } from "./project-dir.js";
import { projectFolderSessionStore } from "./rewind.js";

interface NamedSession {
  cwd: string;
  sessionId: string;
  configDir: string;
  name: string;
}

/**
 * Names a session the way `/rename` does, so it reads the same in `claude --resume`. False while
 * Claude Code has not saved the session yet: naming it then would leave a transcript with no chat.
 */
export async function nameClaudeSession(input: NamedSession): Promise<boolean> {
  const transcriptPath = await claudeTranscriptPath(input);
  try {
    await stat(transcriptPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
  await renameSession(input.sessionId, input.name, {
    dir: input.cwd,
    sessionStore: projectFolderSessionStore(path.dirname(transcriptPath)),
  });
  return true;
}

/** Copies a session, with everything said in it, beside the one it came from. */
export async function duplicateClaudeSession(input: NamedSession): Promise<string> {
  const copy = await forkSession(input.sessionId, {
    title: input.name,
    sessionStore: projectFolderSessionStore(path.dirname(await claudeTranscriptPath(input))),
  });
  return copy.sessionId;
}
