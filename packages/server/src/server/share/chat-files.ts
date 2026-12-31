import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, open, readdir, readFile, realpath, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { pipeline } from "node:stream/promises";
import { writePrivateFileAtomic } from "../private-files.js";
import {
  claudeConfigDir,
  claudeProjectDir,
  claudeTranscriptPath,
} from "../agent/providers/claude/project-dir.js";
import { movePathsInLine, movePathsInValue, type PathMove } from "./move-paths.js";

/** The agents whose chats are files that another PC can carry on from. */
export type ChatFamily = "claude" | "codex" | "gemini";

export interface ChatFile {
  /** Where it is on this PC. */
  file: string;
  /** Its place in the copy; each family knows what to do with it on the other side. */
  name: string;
  /** Up to the last whole line, for a file the agent may still be adding to. */
  size: number;
}

export interface ChatLocation {
  cwd: string;
  sessionId: string;
  env?: NodeJS.ProcessEnv;
}

export class ChatNotFoundError extends Error {
  constructor() {
    super("The job's chat could not be found on this PC.");
    this.name = "ChatNotFoundError";
  }
}

export async function findChatFiles(
  family: ChatFamily,
  location: ChatLocation,
): Promise<ChatFile[]> {
  const files = await FAMILIES[family].find(location);
  if (files.length === 0) throw new ChatNotFoundError();
  return files;
}

/** Writes the copied chat where this PC's agent looks for it, with the folder's new path in it. */
export async function placeChatFiles(
  family: ChatFamily,
  input: ChatLocation & { from: string; names: readonly string[]; moves: readonly PathMove[] },
): Promise<string[]> {
  const written: string[] = [];
  const target = await FAMILIES[family].target(input);
  for (const name of input.names) {
    const destination = target(name);
    await mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
    await rewrite(path.join(input.from, name), destination, input.moves);
    written.push(destination);
  }
  return written;
}

interface FamilyFiles {
  find(location: ChatLocation): Promise<ChatFile[]>;
  target(location: ChatLocation): Promise<(name: string) => string>;
}

const FAMILIES: Record<ChatFamily, FamilyFiles> = {
  claude: {
    async find({ cwd, sessionId, env = process.env }) {
      const configDir = claudeConfigDir(env);
      const transcript = await claudeTranscriptPath({ cwd, sessionId, configDir });
      const main = await wholeLines(transcript, `${sessionId}.jsonl`);
      if (!main) return [];
      const beside = path.join(path.dirname(transcript), sessionId);
      return [main, ...(await filesUnder(beside, sessionId))];
    },
    async target({ cwd, env = process.env }) {
      const dir = await claudeProjectDir(cwd, { configDir: claudeConfigDir(env) });
      return (name) => path.join(dir, name);
    },
  },
  codex: {
    async find({ sessionId, env = process.env }) {
      const root = path.join(codexHome(env), "sessions");
      const names = await readdir(root, { recursive: true }).catch(() => [] as string[]);
      const files: ChatFile[] = [];
      for (const name of names) {
        if (!name.endsWith(`${sessionId}.jsonl`)) continue;
        const found = await wholeLines(path.join(root, name), name.split(path.sep).join("/"));
        if (found) files.push(found);
      }
      return files;
    },
    async target({ env = process.env }) {
      return (name) => path.join(codexHome(env), "sessions", name);
    },
  },
  gemini: {
    async find({ cwd, sessionId, env = process.env }) {
      const slug = await geminiSlug(cwd, env, false);
      if (!slug) return [];
      const chats = path.join(geminiHome(env), "tmp", slug, "chats");
      const files: ChatFile[] = [];
      for (const name of await readdir(chats).catch(() => [] as string[])) {
        const file = path.join(chats, name);
        if (!name.includes(sessionId.slice(0, 8)) || !(await mentions(file, sessionId))) continue;
        files.push({ file, name, size: (await stat(file)).size });
      }
      return files;
    },
    async target({ cwd, env = process.env }) {
      const slug = (await geminiSlug(cwd, env, true))!;
      return (name) => path.join(geminiHome(env), "tmp", slug, "chats", name);
    },
  },
};

function codexHome(env: NodeJS.ProcessEnv): string {
  return env.CODEX_HOME ?? path.join(env.HOME ?? os.homedir(), ".codex");
}

function geminiHome(env: NodeJS.ProcessEnv): string {
  return path.join(env.GEMINI_CLI_HOME ?? env.HOME ?? os.homedir(), ".gemini");
}

/** Gemini names each project's folder in one list, which it writes when it first opens there. */
async function geminiSlug(
  cwd: string,
  env: NodeJS.ProcessEnv,
  create: boolean,
): Promise<string | null> {
  const file = path.join(geminiHome(env), "projects.json");
  const list = await readFile(file, "utf8")
    .then((text) => JSON.parse(text) as { projects?: Record<string, string> })
    .catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return {} as { projects?: Record<string, string> };
      throw error;
    });
  const folder = await realpath(cwd).catch(() => cwd);
  const known = list.projects?.[folder] ?? list.projects?.[cwd];
  if (known || !create) return known ?? null;
  const taken = new Set(Object.values(list.projects ?? {}));
  const base =
    path
      .basename(folder)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "project";
  let slug = base;
  for (let next = 1; taken.has(slug); next += 1) slug = `${base}-${next}`;
  const next = { ...list, projects: { ...list.projects, [folder]: slug } };
  await writePrivateFileAtomic(file, JSON.stringify(next, null, 2));
  for (const place of ["tmp", "history"]) {
    const dir = path.join(geminiHome(env), place, slug);
    await mkdir(dir, { recursive: true });
    await writePrivateFileAtomic(path.join(dir, ".project_root"), folder);
  }
  return slug;
}

async function mentions(file: string, text: string): Promise<boolean> {
  return (await readFile(file, "utf8")).includes(text);
}

async function filesUnder(dir: string, prefix: string): Promise<ChatFile[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true }).catch(() => []);
  const files: ChatFile[] = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    const name = `${prefix}/${path.relative(dir, file).split(path.sep).join("/")}`;
    const found = name.endsWith(".jsonl")
      ? await wholeLines(file, name)
      : { file, name, size: (await stat(file)).size };
    if (found) files.push(found);
  }
  return files;
}

async function wholeLines(file: string, name: string): Promise<ChatFile | null> {
  const handle = await open(file, "r").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!handle) return null;
  try {
    let end = (await handle.stat()).size;
    const buffer = Buffer.alloc(64 * 1024);
    while (end > 0) {
      const start = Math.max(0, end - buffer.length);
      const { bytesRead } = await handle.read(buffer, 0, end - start, start);
      const newline = buffer.subarray(0, bytesRead).lastIndexOf(10);
      if (newline !== -1) return { file, name, size: start + newline + 1 };
      end = start;
    }
    return { file, name, size: 0 };
  } finally {
    await handle.close();
  }
}

async function rewrite(from: string, to: string, moves: readonly PathMove[]): Promise<void> {
  if (!from.endsWith(".jsonl")) {
    const data = await readFile(from);
    if (!from.endsWith(".json")) return writePrivateFileAtomic(to, data);
    const value = movePathsInValue(JSON.parse(data.toString("utf8")), moves);
    return writePrivateFileAtomic(to, JSON.stringify(value, null, 2));
  }
  const lines = createInterface({ input: createReadStream(from), crlfDelay: Infinity });
  await pipeline(
    async function* () {
      for await (const line of lines) yield `${movePathsInLine(line, moves)}\n`;
    },
    createWriteStream(to, { mode: 0o600, flush: true }),
  );
}
