# Claude Code's own MCP servers

Settings > MCP servers shows the servers Claude Code already has: the user's claude.ai connectors, the servers and plugins they set up, and the project's `.mcp.json`. Claude Code loads them itself. Ganger allows their addresses, shows how they are, and passes on the user's switches and sign-ins.

## Whose address gets on the Network list

| Server                                                  | Address                                                        |
| ------------------------------------------------------- | -------------------------------------------------------------- |
| claude.ai connector                                     | All go through `mcp-proxy.anthropic.com`, which is on the list |
| User and local settings, user plugins                   | Added by Ganger, with the server's name as the reason          |
| `.mcp.json`, and plugins a project's settings switch on | Never added. The user presses Allow                            |

A choice made on the Network page wins over all of these.

Agents may write `~/.claude`, so a job could add a server there to open its own way out. An address that first appears while an agent is working, or between a look and the next when one has worked, waits for Allow. `$GANGER_HOME/network/mcp-addresses.json` keeps which ones are trusted and which are waiting.

## Reading the status

`claude mcp list` and the settings files do not say what a job gets, so Ganger starts a Claude Code process in the project's folder, in the same sandbox as a job, and never sends it a prompt. It uses none of the plan. The process stays for a minute after the last question so a switch answers at once.

Two of its answers need correcting before they are shown:

- A server whose address is blocked can come back as `needs-auth`, from Claude Code's memory of an earlier try. Ganger checks the address against the list first.
- A server on this PC that stops at once only says "Connection closed". Ganger starts it again the same way to read what it printed.

Switches are saved by Claude Code under the main checkout, also for a job's worktree, so `/mcp` in a terminal shows the same.

## Signing in

`claude mcp login` listens on a localhost port, which a browser cannot reach inside the sandbox. Ganger listens outside instead, gives Claude Code that address to send the browser to, and hands back the address the browser arrives with. The sign-in itself stays between Claude Code and the server. The SDK's types leave out both requests (`mcpAuthenticate`, `mcpSubmitOAuthCallbackUrl`).

claude.ai connectors sign in on claude.ai.

## Other agents

"Give your own servers to the other agents too" covers user and local settings only. Connectors need the claude.ai sign-in, plugins belong to Claude Code, and `.mcp.json` is not the user's.
