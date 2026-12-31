import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { claudeProjectFolder } from "../agent/providers/claude/project-dir.js";
import { findChatFiles, placeChatFiles } from "./chat-files.js";
import { CHUNK_BYTES, ChunkStore, describeFile, PackedFileSchema, readChunk } from "./chunks.js";
import { movePathsInLine, movePathsInText } from "./move-paths.js";

let dir = "";
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "ganger-share-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("chunks", () => {
  it("sends only the new end of a chat that grew, and refuses a damaged piece", async () => {
    const chat = path.join(dir, "chat.jsonl");
    writeFileSync(chat, Buffer.alloc(CHUNK_BYTES * 2 + 10, "a"));
    const first = await describeFile(chat, "chat.jsonl");
    const store = new ChunkStore(path.join(dir, "chunks"));
    // The two full chunks are the same bytes, so they travel once.
    expect(await store.missing([first])).toHaveLength(2);
    for (const [index, sha] of first.chunks.entries())
      await store.put(sha, await readChunk(chat, index));
    expect(await store.missing([first])).toEqual([]);

    writeFileSync(chat, "more\n", { flag: "a" });
    const second = await describeFile(chat, "chat.jsonl");
    const missing = await store.missing([second]);
    expect(missing).toEqual([second.chunks[2]]);
    await expect(store.put(missing[0]!, Buffer.from("wrong"))).rejects.toThrow("damaged");
    await store.put(missing[0]!, await readChunk(chat, 2));
    await store.assemble(second, path.join(dir, "copy.jsonl"));
    expect(readFileSync(path.join(dir, "copy.jsonl")).equals(readFileSync(chat))).toBe(true);
  });

  it("keeps another PC's file names inside the copy", () => {
    const file = { size: 0, sha256: "0".repeat(64), chunks: [] };
    for (const name of ["../x", "/etc/passwd", "a/../../b", "a//b", ""]) {
      expect(PackedFileSchema.safeParse({ ...file, path: name }).success).toBe(false);
    }
    expect(PackedFileSchema.safeParse({ ...file, path: "a/.env" }).success).toBe(true);
  });
});

describe("a chat in a folder with another path", () => {
  const moves = [
    { from: "/home/dan/shop", to: "/home/danny/code/shop" },
    { from: "/home/dan/shop/wt/one", to: "/home/danny/wt/one" },
  ];

  it("changes the folder and nothing that only starts like it", () => {
    expect(movePathsInText("Read /home/dan/shop/wt/one/a.ts in /home/dan/shop.", moves)).toBe(
      "Read /home/danny/wt/one/a.ts in /home/danny/code/shop.",
    );
    expect(movePathsInText("/home/dan/shop-old /home/dan/shop.bak", moves)).toBe(
      "/home/dan/shop-old /home/dan/shop.bak",
    );
  });

  it("leaves signed text and unrelated lines byte for byte", () => {
    const thinking = { type: "thinking", thinking: "/home/dan/shop", signature: "/home/dan/shop" };
    const line = JSON.stringify({ cwd: "/home/dan/shop", content: [thinking] });
    expect(JSON.parse(movePathsInLine(line, moves))).toEqual({
      cwd: "/home/danny/code/shop",
      content: [thinking],
    });
    expect(movePathsInLine('{ "a" :  1 }', moves)).toBe('{ "a" :  1 }');
  });

  it.each(["claude", "codex", "gemini"] as const)("carries a %s chat across", async (family) => {
    const sessionId = "0d9c1f7e-1111-4222-8333-444455556666";
    const [here, there, copy] = ["here", "there", "copy"].map((name) => path.join(dir, name)) as [
      string,
      string,
      string,
    ];
    const [cwd, otherCwd] = [path.join(here, "shop"), path.join(there, "code/shop")];
    mkdirSync(cwd, { recursive: true });
    mkdirSync(otherCwd, { recursive: true });
    const env = (home: string) => ({
      HOME: home,
      CLAUDE_CONFIG_DIR: path.join(home, ".claude"),
      CODEX_HOME: path.join(home, ".codex"),
      GEMINI_CLI_HOME: home,
    });
    const record = JSON.stringify({ sessionId, cwd, text: `edited ${cwd}/a.ts` });
    const place = {
      claude: `.claude/projects/${claudeProjectFolder(cwd)}/${sessionId}.jsonl`,
      codex: `.codex/sessions/2026/12/31/rollout-2026-12-31T10-00-00-${sessionId}.jsonl`,
      gemini: ".gemini/tmp/shop/chats/session-2026-12-31-0d9c1f7e.json",
    }[family];
    const file = path.join(here, place);
    mkdirSync(path.dirname(file), { recursive: true });
    if (family === "gemini") {
      writeFileSync(file, record);
      writeFileSync(
        path.join(here, ".gemini/projects.json"),
        JSON.stringify({ projects: { [cwd]: "shop" } }),
      );
    } else {
      writeFileSync(file, `${record}\n{"half a li`);
    }

    const found = await findChatFiles(family, { cwd, sessionId, env: env(here) });
    expect(found).toHaveLength(1);
    const target = path.join(copy, found[0]!.name);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, readFileSync(found[0]!.file).subarray(0, found[0]!.size));

    await placeChatFiles(family, {
      cwd: otherCwd,
      sessionId,
      env: env(there),
      from: copy,
      names: found.map((entry) => entry.name),
      moves: [{ from: cwd, to: otherCwd }],
    });
    const again = await findChatFiles(family, { cwd: otherCwd, sessionId, env: env(there) });
    expect(again).toHaveLength(1);
    expect(JSON.parse(readFileSync(again[0]!.file, "utf8"))).toEqual({
      sessionId,
      cwd: otherCwd,
      text: `edited ${otherCwd}/a.ts`,
    });
  });
});
