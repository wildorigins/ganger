import type { StreamItem, UserMessageItem } from "@/types/stream";

/** The user's own messages an agent can go back to, newest first. */
export function listRewindTargets(...parts: readonly (readonly StreamItem[])[]): UserMessageItem[] {
  return parts
    .flat()
    .filter(
      (item): item is UserMessageItem =>
        item.kind === "user_message" && Boolean(item.messageId) && !item.sender,
    )
    .toReversed();
}
