import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, readdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  PRIVATE_DIRECTORY_MODE,
  PRIVATE_FILE_MODE,
  writePrivateFileAtomic,
} from "../private-files.js";

/** Chats only grow at the end, so with fixed chunks each copy sends the new tail and no more. */
export const CHUNK_BYTES = 1024 * 1024;

const Sha256Schema = z.string().regex(/^[0-9a-f]{64}$/);

/** A path under a folder of ours. Another PC names it, so it must not be able to leave. */
export const RelativePathSchema = z
  .string()
  .min(1)
  .max(4096)
  .refine(isSafeRelativePath, "Not a path inside the folder");

export const PackedFileSchema = z.object({
  path: RelativePathSchema,
  size: z.number().int().nonnegative(),
  sha256: Sha256Schema,
  chunks: z.array(Sha256Schema),
});
export type PackedFile = z.infer<typeof PackedFileSchema>;

export function isSafeRelativePath(value: string): boolean {
  if (value.includes("\0") || value.includes("\\") || path.posix.isAbsolute(value)) return false;
  return value.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

export function sha256(data: Uint8Array | string): string {
  return createHash("sha256").update(data).digest("hex");
}

/** Reads up to `limit` bytes, so a file something still adds to is taken as it was. */
export async function describeFile(
  file: string,
  name: string,
  limit = Number.POSITIVE_INFINITY,
): Promise<PackedFile> {
  const size = Math.min((await stat(file)).size, limit);
  const whole = createHash("sha256");
  const chunks: string[] = [];
  let read = 0;
  if (size > 0) {
    const stream = createReadStream(file, { end: size - 1, highWaterMark: CHUNK_BYTES });
    let pending: Buffer[] = [];
    let length = 0;
    const cut = () => {
      chunks.push(sha256(Buffer.concat(pending, length)));
      pending = [];
      length = 0;
    };
    for await (const data of stream as AsyncIterable<Buffer>) {
      whole.update(data);
      read += data.length;
      for (let at = 0; at < data.length; ) {
        const piece = data.subarray(at, at + CHUNK_BYTES - length);
        pending.push(piece);
        length += piece.length;
        at += piece.length;
        if (length === CHUNK_BYTES) cut();
      }
    }
    if (length > 0) cut();
  }
  if (read !== size) throw new Error(`${name} changed while it was being read.`);
  return { path: name, size, sha256: whole.digest("hex"), chunks };
}

export async function readChunk(file: string, index: number): Promise<Buffer> {
  const handle = await open(file, "r");
  try {
    const buffer = Buffer.alloc(CHUNK_BYTES);
    let length = 0;
    while (length < CHUNK_BYTES) {
      const { bytesRead } = await handle.read(
        buffer,
        length,
        CHUNK_BYTES - length,
        index * CHUNK_BYTES + length,
      );
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    return buffer.subarray(0, length);
  } finally {
    await handle.close();
  }
}

/**
 * Chunks received and not yet put together. They stay when the link drops, so the next try only
 * asks for what is still missing.
 */
export class ChunkStore {
  constructor(private readonly dir: string) {}

  async missing(files: readonly PackedFile[]): Promise<string[]> {
    const here = new Set(await readdir(this.dir).catch(() => []));
    return [...new Set(files.flatMap((file) => file.chunks))].filter((sha) => !here.has(sha));
  }

  async put(sha: string, data: Buffer): Promise<void> {
    if (sha256(data) !== Sha256Schema.parse(sha)) throw new Error("A piece arrived damaged.");
    await writePrivateFileAtomic(path.join(this.dir, sha), data);
  }

  /** Puts a file together and checks it is the one that was sent. */
  async assemble(file: PackedFile, destination: string): Promise<void> {
    await mkdir(path.dirname(destination), { recursive: true, mode: PRIVATE_DIRECTORY_MODE });
    const whole = createHash("sha256");
    const handle = await open(destination, "w", PRIVATE_FILE_MODE);
    let size = 0;
    try {
      for (const sha of file.chunks) {
        const data = await readFile(path.join(this.dir, sha));
        whole.update(data);
        size += data.length;
        await handle.writeFile(data);
      }
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (size !== file.size || whole.digest("hex") !== file.sha256) {
      throw new Error(`${file.path} arrived damaged.`);
    }
  }

  /** Chunks of an earlier copy that a new one shares. */
  async seed(files: readonly PackedFile[], dir: string, wanted: ReadonlySet<string>) {
    for (const file of files) {
      for (const [index, sha] of file.chunks.entries()) {
        if (!wanted.has(sha)) continue;
        const data = await readChunk(path.join(dir, file.path), index).catch(() => null);
        if (data && sha256(data) === sha) await this.put(sha, data);
      }
    }
  }

  async clear(): Promise<void> {
    await rm(this.dir, { recursive: true, force: true });
  }
}
