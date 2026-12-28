# Tabs and chats

The strip above the content holds open chats and jobs from any project. The code is in `packages/app/src/shell/tabs`. Workspaces keep upstream's own tabs, and both strips draw with `ResolvedWorkspaceDesktopTabsRow`; the `strip` prop is everything the shell changes about it.

## A chat is a job without a card

Both are agents, and both use the `job/[agentId]` route. The `ganger.chat` label decides: `"1"` is a chat, anything else is a job. **Make it a job** sets it to `"0"`, so the folder, history and tab stay as they are. Anything that counts, lists or schedules jobs has to leave chats out with `isChatAgent`.

A chat runs in the project's own folder. A job gets a worktree.

## A tab is a view

Closing one leaves the agent running. The strip closes a tab by itself only when its agent is archived while the tab is open.

## The address leads

- Opening a chat or job means going to its address. `ShellTabs` opens or focuses the tab from there, so links, notifications and the board need no code for tabs.
- Moving between tabs replaces the address. Back returns to the page the first one was opened from.
- On wide layouts `ShellTabDeck` draws the content over the route, which renders nothing. The deck keeps recent tabs mounted, so a preview or a terminal carries on when you come back. A phone has no strip and the route draws the screen.
- A screen in the deck may be hidden or in the unfocused half of a split. Shortcuts and timeline sync read `JobScreenPlace` instead of assuming they are on screen.

## What comes back after a restart

| What                                     | Where it is stored                                                            |
| ---------------------------------------- | ----------------------------------------------------------------------------- |
| Tabs, order, pins, split, in front       | `ganger:shell-tabs`                                                           |
| Names                                    | The agent, on the host                                                        |
| Unsent text                              | The composer's drafts                                                         |
| Scroll position                          | `ganger:chat-scroll`, only when not at the end. See [looks.md](looks.md)      |
| A look of its own                        | `ganger:shell-tabs`                                                           |
| History carried by **Move to a project** | Not stored. The tab remembers which chat it came from and asks the host again |

**Move to a project** starts a new chat with the old one's history. An agent's session belongs to its folder, so the original stays where it was.

On the web, `onLayout` added to a view that is already mounted never fires. A screen that swaps a loading view for the real one needs a `key` before it can measure itself.
