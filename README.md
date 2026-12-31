<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/banner-light.webp">
  <img alt="Ganger. Run AI coding agents on your own PC." src="docs/assets/banner-dark.webp" width="100%">
</picture>

**[Wild OS](https://github.com/wildorigins/wildos)** · **[wildos.io](https://wildos.io)** · **[What it does](#what-it-does)** · **[Privacy](#ganger-sends-nothing-of-its-own)** · **[Install](#install)** · **[Build from source](#build-from-source)**

</div>

Ganger runs AI coding agents on your own PC and turns them into a team you can manage. You describe a goal, Ganger splits it into jobs, hands each job to an agent in its own folder and branch, checks the work, and puts it in front of you to approve and merge. You step in only when an agent needs an answer or a decision.

It works with the agents you already pay for (Claude Code, Codex, Gemini, Grok, OpenCode and more), with any OpenAI-compatible API, and with local models running on your own machine. Ganger has no cloud, account or tracking of its own. Every address your agents can reach is on a list you control.

Ganger is a Wild OS app and comes as standard in the **Wild OS Store**.

<img src="docs/assets/board.webp" alt="The Ganger board with jobs in Up next, Working, Needs you and Review" width="100%">

## Part of Wild OS

Ganger is made by Wild Origins for [Wild OS](https://github.com/wildorigins/wildos), the hardened Linux desktop with Windows ease. It sits in the Wild OS section of the Store next to Wild OS's other own apps, so it's one click to install, and one click to reinstall if you remove it. Updates come through the Store like every other app, which is why Ganger has no updater of its own.

It follows the Wild OS design system (Albert Sans, the same colours and surfaces, the same switches and dialogs) and opens on the Wild OS loading splash, so it looks and behaves like the rest of the desktop rather than a web page in a window.

## What it does

### Plan a goal into jobs

Type what you want on the board, for example "send customers a reminder before their booking". The planner writes it up as a set of jobs and says which ones wait for others. Each job gets the agent you chose to do the work under Connections, and you can change it per job. You can rename, rewrite, add or drop jobs, and choose whether each job gets its own branch and folder (so agents never touch each other's work) and whether a second agent reviews every job before it reaches you. Nothing starts until you press Start. Jobs that wait on others start when those finish, a few at a time.

<img src="docs/assets/plan.webp" alt="The planner turning one goal into four jobs, each with an agent" width="100%">

### The board

Every job sits in one of four columns: **Up next**, **Working**, **Needs you** and **Review**. Cards show the project, which part of the plan it is, what the agent is doing right now and how long it has been going. When an agent has a question, the card shows the question itself with an Answer button, so you don't have to open the job to find out what it wants. The rail on the left holds the Board, Jobs, Templates, Schedules and your projects, plus a quiet line saying whether the network is locked and how many requests were blocked today.

### The job view

Open a job to see the conversation with its agent on one side and the work on the other. **Preview** runs the project on a free port so you can click through the change, with a phone-sized view. **Changes**, **Terminal** and **Files** show exactly what the agent has touched. The checks bar along the bottom shows the project's tests, types and lint as they run, and which agent will review the job afterwards.

<img src="docs/assets/job.webp" alt="A job with the agent's chat on the left and a live preview of the page it built on the right" width="100%">

### Permissions, checkpoints and limits for each job

Each job has its own levels for editing files, running commands, installing packages, committing and pushing: allowed, ask first, or never. When it asks, the request shows up as a card: allow once, always for this job, or deny. Ganger takes checkpoints as the job goes, so you can step back to any earlier point. Each job also shows its time and token use and stops itself at the limits you set. A job waiting on your answer doesn't count against its time limit.

<img src="docs/assets/job-detail.webp" alt="A job's permissions, checkpoints and limits panel" width="100%">

### Review, then merge

When a job is done, its checks have passed and its reviewer has had a look, it lands in Review. You get the file list, the diff and the reviewer's verdict. Click any line to leave a comment, and send the comments back to the agent as one batch. When you're happy, approve and merge, or open a pull request on GitHub instead.

<img src="docs/assets/review.webp" alt="The review screen with the diff, a line comment and the Approve and merge button" width="100%">

### Two attempts, keep the better one

For a job that matters, run a second attempt on another agent. Ganger lays the two results side by side (a summary, files changed, lines, tests passed, time and tokens) and marks the one with better test results. Keep one and the other is archived with its branch and folder.

<img src="docs/assets/compare.webp" alt="Two attempts at the same job compared side by side" width="100%">

### Jobs, templates and schedules

**Jobs** is the history of everything Ganger has run, and its search reads titles, chats and changes. **Templates** are jobs you run often, such as updating dependencies or writing release notes, saved once and started in one click. Any template can run on a **schedule**, and if you tell Ganger not to start new jobs in quiet hours, a scheduled one waits for them to end. You can also start jobs straight from a project's open **GitHub issues**, read with the GitHub CLI (`gh`).

<table>
  <tr>
    <td width="50%"><img src="docs/assets/jobs.webp" alt="Jobs history with search"></td>
    <td width="50%"><img src="docs/assets/templates.webp" alt="Templates, each with an optional schedule"></td>
  </tr>
  <tr>
    <td><img src="docs/assets/issues.webp" alt="Starting jobs from GitHub issues"></td>
    <td><img src="docs/assets/project.webp" alt="Project setup"></td>
  </tr>
</table>

### Project setup

Each project keeps its own setup script for new job folders, the command Preview uses to run it, the checks a job must pass before Review, its `AGENTS.md` (edited right in Ganger) and its GitHub link.

### Notifications you can act on

When a job needs you or is ready for review, you get a desktop notification with the buttons in it. Answer a question, type a reply, approve, or merge without switching to Ganger. Ganger has to be running for them, and they respect your quiet hours.

<img src="docs/assets/notify.webp" alt="Ganger notifications with Answer and Approve and merge buttons" width="480">

### Command palette and keys

Press **Ctrl K** to find any job, plan a goal, start from a template, answer a waiting agent or jump to a setting. Ganger's own shortcuts plan a goal, start from a template, answer the next question, approve and merge, send back, stop the open job and go to the Board or Jobs, and you can change them under Appearance and keys.

<img src="docs/assets/palette.webp" alt="The command palette" width="100%">

### Plan limits at a glance

The header shows how much of your plan's limit you've used for the agents installed on your PC, with a breakdown in a popover. The figures come from each agent's own service, at addresses on your network list. An expired sign-in renews itself, and Ganger asks you to sign in only if that fails.

### Three looks, light and dark

**Wild** is the look in most of these pictures. **Terminal** is monospaced with square corners, one line per tool and a status line, like Claude Code in a terminal, except that links, images, approvals and diffs still work. It comes in Wild night, Phosphor and Paper. **Chat** is one calm column for long conversations.

Press **Ctrl Shift L** to move to the next look. You keep your place and anything you were typing. You can also give a single tab its own look.

<img src="docs/assets/terminal.webp" alt="A chat in the Terminal look" width="100%">

Ganger follows the Wild OS theme, in light or dark, or you can pick one under Appearance and keys.

<img src="docs/assets/light.webp" alt="The Ganger board in light mode" width="100%">

## Settings

Settings has its own navigation and covers seven areas.

| Page                       | What it holds                                                                                                                                                                                                                                                        |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Connections**            | Agents installed on this PC and whether they're signed in, OpenAI-compatible API keys (OpenRouter and others), and local models such as LM Studio and Ollama. You choose who plans, who works, who reviews and which model handles quick tasks like commit messages. |
| **Network**                | The allow list your agents are held to, how often each address was used today, everything blocked today with a one-click Allow, and whether your phone and other PCs can reach Ganger.                                                                               |
| **MCP servers**            | Ganger's own MCP server (how the planner hands out work) and the servers you add. Online servers are added to the network list automatically.                                                                                                                        |
| **Permissions and limits** | The defaults new jobs start with: permission levels, time and token limits, agents running at once, the pause level and the fallback agent.                                                                                                                          |
| **Notifications**          | What jobs tell you about, and quiet hours.                                                                                                                                                                                                                           |
| **Appearance and keys**    | The look, Terminal colours and font, theme, text size and shortcuts.                                                                                                                                                                                                 |
| **Storage**                | What Ganger keeps on disk, and clean-up. Clean-up only ever deletes Ganger's own job folders.                                                                                                                                                                        |

<table>
  <tr>
    <td width="50%"><img src="docs/assets/connections.webp" alt="Settings, Connections"></td>
    <td width="50%"><img src="docs/assets/network.webp" alt="Settings, Network"></td>
  </tr>
  <tr>
    <td><img src="docs/assets/mcp.webp" alt="Settings, MCP servers"></td>
    <td><img src="docs/assets/permissions.webp" alt="Settings, Permissions and limits"></td>
  </tr>
</table>

API keys are kept in the system keyring, never in plain config. If your desktop has no keyring, the Add a connection dialog tells you, and the key is stored in a file only you can read.

## Ganger sends nothing of its own

Most agent managers come with a cloud attached: a relay, a hosted web app, a plugin registry, crash reports, usage tracking, update checks. Ganger has none of them. The only traffic is what your agents need to do their work (including their plan limits and model lists) and what you explicitly ask for.

That's enforced, not promised. On Linux, agents and job terminals run in a Bubblewrap sandbox with no network of their own. The only way out is through Ganger's proxy, which lets requests through to the addresses on your allow list and refuses everything else. Git over SSH goes through the same proxy. When an agent tries an address that isn't on the list, its chat asks you: allow it once, for the rest of that turn, always, or no. The agent's command waits up to a minute for the answer, and only you can give it, never the agent. Every refusal is logged and shown on the Network page, so you can see exactly what tried to call home. Agents can write only to their own job folder, `/tmp`, their own settings and cache folders and package caches, and your SSH keys, keyrings and browser profiles are hidden from them. MCP servers on your PC can write only to the job folder.

It has limits. Anything reachable through a Unix socket, such as Docker's or D-Bus, is still reachable from the sandbox. OpenCode's server runs outside it for now, and the Network page says so. Where Bubblewrap can't make a sandbox, agents are only asked to use the proxy, and the Network page says blocking is off.

|                               | Ganger                                                      |
| ----------------------------- | ----------------------------------------------------------- |
| Account                       | None                                                        |
| Usage tracking, crash reports | None                                                        |
| Relay or hosted web app       | None. Other devices connect straight to your PC             |
| Plugin registry               | None by default. Local plugins and sources you type in work |
| Updates                       | Through the Wild OS Store. No updater in the app            |
| Changelog                     | Bundled with the app, not fetched                           |
| Notifications                 | Local only                                                  |

The engineering detail, including what's still on the list to check, is in [`GANGER.md`](GANGER.md).

## Your phone and other PCs

Off by default. Turn it on under Settings, Network, and your phone or another PC can check on jobs and answer questions over your home network, or from anywhere over your own VPN (Tailscale or WireGuard). Devices pair with a link that pins this PC's key, and all traffic between them is encrypted end to end. There's no relay in between, and changing the setting doesn't restart anything.

## Supported agents

Claude Code, Codex, Gemini CLI, Grok, OpenCode, Cursor, GitHub Copilot, Kimi, Pi, Amp and any other agent that speaks the Agent Client Protocol. Any OpenAI-compatible API and local model servers work too. Ganger uses each agent's own sign-in and plan, so you keep paying the companies you already pay and nobody else.

## Install

On Wild OS, open the **Store**, go to the Wild OS section and install **Ganger**. That's it.

Ganger is also built as a `.deb` for the Wild OS app repository. Other Debian-based distros can build it from source (below), but the sandboxing and Store updates are designed around Wild OS.

## Build from source

```sh
git clone https://github.com/wildorigins/ganger.git
cd ganger
npm install
npm run dev          # the daemon on 127.0.0.1:6768
npm run dev:app      # the interface on localhost:8081, using that daemon
npm run dev:desktop  # the desktop app
npm run typecheck
npm run test
```

| Package                      | What it is                                                                                    |
| ---------------------------- | --------------------------------------------------------------------------------------------- |
| `packages/server`            | The daemon: agent lifecycle, the WebSocket API, the MCP server, the network proxy and sandbox |
| `packages/desktop`           | The desktop app                                                                               |
| `packages/app`               | The interface                                                                                 |
| `packages/cli`               | The `ganger` command                                                                          |
| `packages/client`            | The client library the app and CLI use to talk to the daemon                                  |
| `packages/protocol`          | The messages shared by all of the above                                                       |
| `packages/secure-channel`    | The encrypted channel between the daemon and paired devices                                   |
| `packages/plugin`, `plugins` | The plugin SDK and built-in plugins                                                           |

Engineering notes live in [`docs/`](docs). Start with `docs/architecture.md` and `docs/development.md`.

## Licence

Ganger is free and open source under the Apache 2.0 licence. It began as a fork of another Apache 2.0 project, credited in [`NOTICE`](NOTICE) as the licence requires. See [`LICENSE`](LICENSE).

<sub>A Wild Origins project, made for [Wild OS](https://github.com/wildorigins/wildos). Agent names and logos belong to their owners. Ganger isn't affiliated with any of them.</sub>
