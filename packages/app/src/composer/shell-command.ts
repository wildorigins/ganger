/**
 * The command in a message that starts with `!`, for agents that take one. Attachments make it a
 * message like any other, because a shell has no use for them.
 */
export function readShellCommand(input: {
  text: string;
  hasAttachments: boolean;
  isSupported: boolean;
}): string | null {
  if (!input.isSupported || input.hasAttachments || !input.text.startsWith("!")) return null;
  return input.text.slice(1).trim() || null;
}
