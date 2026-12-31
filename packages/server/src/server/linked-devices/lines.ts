import type { Duplex } from "node:stream";

export const MAX_LINE_BYTES = 1024 * 1024;
const NEWLINE = 0x0a;

/** Reads one line and leaves everything after it in the stream, for whoever reads it next. */
export function readFirstLine(stream: Duplex, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let size = 0;
    const done = () => {
      clearTimeout(timer);
      stream.off("readable", onReadable);
      stream.off("close", onEnd);
      stream.off("end", onEnd);
    };
    const fail = (message: string) => {
      done();
      reject(new Error(message));
    };
    const onEnd = () => fail("The stream closed before its first line");
    const onReadable = () => {
      let chunk = stream.read() as Buffer | null;
      while (chunk) {
        const end = chunk.indexOf(NEWLINE);
        if (end >= 0) {
          parts.push(chunk.subarray(0, end));
          done();
          const rest = chunk.subarray(end + 1);
          if (rest.length > 0) stream.unshift(rest);
          resolve(Buffer.concat(parts).toString("utf8"));
          return;
        }
        size += chunk.length;
        if (size > MAX_LINE_BYTES) {
          fail("The first line is too long");
          return;
        }
        parts.push(chunk);
        chunk = stream.read() as Buffer | null;
      }
    };
    const timer = setTimeout(() => fail("No first line came"), timeoutMs);
    stream.on("readable", onReadable);
    stream.once("close", onEnd);
    stream.once("end", onEnd);
  });
}

/** Hands over each line as it comes. A line over the limit ends the stream. */
export function readLines(stream: Duplex, onLine: (line: string) => void): void {
  let parts: Buffer[] = [];
  let size = 0;
  stream.on("data", (data: Buffer) => {
    let chunk = data;
    for (;;) {
      const end = chunk.indexOf(NEWLINE);
      if (end < 0) break;
      parts.push(chunk.subarray(0, end));
      const line = Buffer.concat(parts).toString("utf8");
      parts = [];
      size = 0;
      chunk = chunk.subarray(end + 1);
      if (line.trim()) onLine(line);
    }
    if (chunk.length === 0) return;
    parts.push(chunk);
    size += chunk.length;
    if (size > MAX_LINE_BYTES) stream.destroy();
  });
}
