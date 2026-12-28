import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

// Claude Code keeps one of these for every process it runs, and removes it on the way out. A killed
// one leaves it behind, so the start time tells it apart from a later process with the same id.
const LiveSessionSchema = z.object({
  pid: z.number().int().positive(),
  sessionId: z.string(),
  entrypoint: z.string().optional(),
  procStart: z.string().optional(),
});

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // Someone else's process still counts as running.
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}

/** Null where there is no /proc to ask. */
async function readStartTime(pid: number): Promise<string | null> {
  const stat = await readFile(`/proc/${pid}/stat`, "utf8").catch(() => null);
  // Counted from after the name, which can hold spaces and brackets of its own.
  return stat?.slice(stat.lastIndexOf(")") + 2).split(" ")[19] ?? null;
}

async function isRunning(session: z.infer<typeof LiveSessionSchema>): Promise<boolean> {
  if (!isAlive(session.pid)) return false;
  const started = session.procStart ? await readStartTime(session.pid) : null;
  return started === null || started === session.procStart;
}

/** The process id of a Claude Code terminal that has this session open, if there is one. */
export async function findTerminalWithSession(input: {
  configDir: string;
  sessionId: string;
}): Promise<number | null> {
  const folder = path.join(input.configDir, "sessions");
  const names = await readdir(folder).catch(() => []);
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const text = await readFile(path.join(folder, name), "utf8").catch(() => "");
    // Most files are other sessions, so only the ones that name this one are parsed.
    if (!text.includes(input.sessionId)) continue;
    try {
      const session = LiveSessionSchema.parse(JSON.parse(text));
      const isTerminal = session.entrypoint === "cli";
      if (isTerminal && session.sessionId === input.sessionId && (await isRunning(session))) {
        return session.pid;
      }
    } catch {
      // Half written, or a version that keeps something else here.
    }
  }
  return null;
}
