# Claude Code features in chats

What a Claude chat takes from Claude Code in a terminal, and why the parts that touch the transcript are shaped as they are. MCP servers have [their own doc](claude-mcp-servers.md).

## One writer per session

Claude Code appends to one transcript file per session. Two processes on the same session each continue from what they loaded, so one side's turns are lost. **Open in Terminal** moves the session between them:

- `TerminalHandover` (`packages/server/src/server/agent/terminal-handover.ts`) ends Ganger's Claude process before it starts `claude --resume` in a terminal, and refuses while a turn or background work is running.
- The agent carries the `ganger.open-in-terminal` label with the terminal's id. The app shows a bar in the composer's place from that label, and a restarted daemon reads it to know who has the chat.
- The chat comes back when the terminal exits or the user presses **Bring it back**. The transcript is read again and replaces the timeline.
- A chat cleared and not yet used has no transcript, so it opens with `--session-id` instead of `--resume`.

A terminal outside Ganger can open the same session. `live-sessions.ts` looks for it in `~/.claude/sessions` before a turn, and the turn is refused. A killed Claude Code leaves its file there, so the process start time is compared as well as the id.

## Names and copies

A name typed in Ganger is written to the transcript as Claude Code's own custom title, so `claude --resume` lists it. The automatic title is kept in the `ganger.automatic-title` label from that moment, both to keep later automatic titles away from the typed one and to put it back when the name is emptied. Duplicating a chat has Claude Code fork the transcript, and the copy is then imported like a session from a terminal.

## `!` commands

A leading `!` runs the rest as a shell command in the agent's network sandbox. The command and its output go into the transcript in the tags Claude Code's own `!` uses, so either side can read what the other ran. Claude answers afterwards unless `respondToBashCommands` is false in the user's settings. An agent can't send one to another agent.

## `/` commands

Commands that only draw something in Claude Code's own interface never reach the session. The ones with a Ganger screen (`/mcp`, `/model`, `/agents`, `/context`, `/output-style`, `/rewind`) open it, and the rest are left out of the menu. An output style picked in a chat stays with that chat and leaves the user's setting alone.

## Status line

`status-line.ts` runs the user's `statusLine` command with the JSON Claude Code would give it, inside the sandbox. A project's settings count too, as they do in a terminal.

## Hooks

Claude Code reports a blocked message as a system record, plus a result that repeats the text as if Claude had said it. `hook-blocks.ts` recognises the text, and the repeat is dropped.
