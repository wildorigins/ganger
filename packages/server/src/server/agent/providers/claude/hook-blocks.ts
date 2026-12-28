// "PreToolUse:Bash hook error: [the command]: the reason", or for a message
// "UserPromptSubmit operation blocked by hook:\n[the command]: the reason\n\nOriginal prompt: ...".
const BLOCK =
  /^(?:\w+:\S+ hook error|\w+ operation blocked by hook):\s*(?:\[[\s\S]*?\]: )?([\s\S]*?)(?:\n\s*Original prompt:[\s\S]*)?$/;

/** Why one of the user's hooks said no, without the command that said it. */
export function readHookBlock(text: string): string | null {
  return BLOCK.exec(text.trim())?.[1]?.trim() || null;
}
