/**
 * A command typed after `!`. Claude Code keeps one in its transcript as two user messages, the
 * command and what it printed, so writing the same ones lets a chat move between the two.
 */
export function formatShellInput(command: string): string {
  return `<bash-input>${escapeTags(command)}</bash-input>`;
}

export function formatShellOutput({ stdout, stderr }: { stdout: string; stderr: string }): string {
  return `<bash-stdout>${escapeTags(stdout)}</bash-stdout><bash-stderr>${escapeTags(stderr)}</bash-stderr>`;
}

export interface ShellTranscriptText {
  command?: string;
  output?: string;
}

const INPUT = /<bash-input>([\s\S]*?)<\/bash-input>/;
const STDOUT = /<bash-stdout>([\s\S]*?)<\/bash-stdout>/;
const STDERR = /<bash-stderr>([\s\S]*?)<\/bash-stderr>/;

/** Null when the message isn't one of these. A message can hold both halves. */
export function readShellTranscriptText(content: unknown): ShellTranscriptText | null {
  const text = readText(content).trim();
  if (!/^<bash-(input|stdout|stderr)>/.test(text)) return null;
  const command = INPUT.exec(text)?.[1];
  const streams = [STDOUT.exec(text)?.[1], STDERR.exec(text)?.[1]].filter(
    (stream) => stream !== undefined,
  );
  return {
    ...(command === undefined ? {} : { command: unescapeTags(command).trim() }),
    ...(streams.length === 0
      ? {}
      : { output: streams.map(unescapeTags).filter(Boolean).join("\n") }),
  };
}

function readText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((block: unknown) =>
      block && typeof block === "object" && "text" in block && typeof block.text === "string"
        ? block.text
        : "",
    )
    .join("");
}

function escapeTags(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function unescapeTags(text: string): string {
  return text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
}
