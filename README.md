<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/banner-light.webp">
  <img alt="Ganger. Run a team of AI coding agents on your PC. Describe a goal. Ganger splits it into jobs, gives each one an agent and a branch of its own, tests and reviews the work, then asks you to merge." src="docs/assets/banner-dark.webp" width="100%">
</picture>

**[How it works](#how-it-works)** · **[Every feature](#every-feature)** · **[Privacy](#nothing-calls-home)** · **[Agents](#works-with-the-agents-you-already-have)** · **[Install](#install)** · **[Build from source](#build-from-source)**

</div>

# Ganger

**Ganger runs several AI coding agents at once on your own PC, and manages them for you.** You describe what you want. It plans the jobs, hands them out, keeps the agents out of each other's way, runs the checks you turn on, can have a second agent review the result, and brings you finished work to merge.

It uses the agents you already pay for, such as Claude Code, Codex, Gemini and Grok, or models running on your own machine. It has no cloud, no account and no tracking, and it's free and open source.

On a building site, the ganger runs the crew. That's the job here too.

## Why you'd want it

One agent in a terminal is easy. Four is a mess. They edit the same files, one sits for twenty minutes waiting on a question you never saw, another says it's finished when the tests are broken, and you lose track of which window was doing what.

Ganger fixes that.

| One agent in a terminal                                  | Ganger                                                                                    |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| One task at a time, or several that trip over each other | Several jobs at once, each in its own folder and branch unless you say otherwise          |
| You write every prompt                                   | You write one goal and the planner writes the jobs                                        |
| You find out it was stuck when you check                 | Questions come to you, and you answer from the board                                      |
| "Done" means the agent says so                           | Turn on your checks and finished work has to pass them. Another agent can review it first |
| It can contact any address it likes                      | In the sandbox, it can reach only the addresses on your list                              |
| You hit your plan limit halfway through                  | Planned jobs pause before the limit, or move to a fallback agent you choose               |
| Tied to one company's agent                              | Mix them. One plans, another writes, a third reviews                                      |

## How it works

**1. Say what you want.** Type a goal. The planner breaks it into jobs and works out which ones have to wait for others. Rename them, rewrite them, change the agents, add or remove jobs. No job starts until you say so.

<img src="docs/assets/plan.webp" alt="One goal turned into a plan of four jobs, each with an agent, and a button to start them" width="100%">

**2. The crew gets on with it.** Every job gets its own agent, and its own folder and git branch unless you turn that off. The board shows who is working, what's queued, who needs you and what's ready.

<img src="docs/assets/board.webp" alt="The board with jobs in Up next, Working, Needs you and Review" width="100%">

**3. You answer the odd question.** When an agent is stuck, its question is right there on the card.

<img src="docs/assets/question.webp" alt="An agent asking whether to rewrite two old tests or stay on Node 20" width="100%">

**4. You check it and merge it.** When an agent finishes, Ganger runs the checks you've turned on, and sends the job back if they fail. If you picked a reviewer for the plan, a second agent reads the code too. Then you read the changes and merge.

<img src="docs/assets/review.webp" alt="The review screen with the changes, passed checks, the reviewer's verdict and the Approve and merge button" width="100%">

## Every feature

[Run the work](#run-the-work) · [Trust the result](#trust-the-result) · [Stay in control](#stay-in-control) · [Just talk to it](#just-talk-to-it) · [Make it yours](#make-it-yours) · [Away from the desk](#away-from-the-desk)

### Run the work

#### Watch it being built

Open any job to see the agent's conversation on one side and its work on the other. Once you've set the command that runs your app, **Preview** runs it and shows the page live, so you can click through a change while it's being made. Tests, types and lint report along the bottom once they've run.

<img src="docs/assets/job.webp" alt="A job with the agent's conversation on the left and a live preview of the page it built on the right" width="100%">

Switch the preview to phone size, or go to **Changes**, **Terminal** and **Files** to see the work in the job's folder.

<table>
  <tr>
    <td width="50%"><img src="docs/assets/preview-phone.webp" alt="The same preview at phone size"></td>
    <td width="50%"><img src="docs/assets/changes.webp" alt="The Changes tab showing edited files line by line"></td>
  </tr>
</table>

#### Jobs that wait for each other

Text reminders can wait until the email reminders job has finished. Jobs that depend on others start by themselves when those finish, and you choose how many planned jobs run at once. Each starts from your project's base branch, so merge the earlier job first if the next one builds on its code.

#### Set up each project once

Each project keeps the script that gets a new folder ready, the command that runs the app, the checks a job has to pass and the instructions for your agents (`AGENTS.md`). Commit that file, so new job folders include it.

<img src="docs/assets/project.webp" alt="Setup for one project, with its scripts, checks and agent instructions" width="100%">

#### Templates and schedules

Save the jobs you run often, such as updating dependencies or writing release notes, and start them in one click. Put any of them on a schedule and Ganger starts them at that time, as long as it's running.

<img src="docs/assets/templates.webp" alt="Six templates, two of them on a schedule" width="100%">

#### Start from GitHub issues

Pick from a project's open issues, up to 50 at a time. Each one becomes its own job, or the planner takes them together as one goal. This uses GitHub's own `gh` tool and your sign-in.

<img src="docs/assets/issues.webp" alt="The Start from GitHub issues window with two of six open issues picked, and a button to start two jobs" width="100%">

### Trust the result

#### A second agent checks the first

When you plan a goal, you can have one agent review another's work before it reaches you, and it can be a different company's model. The reviewer's notes go back to the first agent once, to fix what was found or say why it disagrees.

#### Comment on a line and send it back

Click any line in the changes, say what's wrong, and send all your comments to the agent together. When you're happy, **Approve and merge**, or open a pull request.

#### Two attempts, keep the better one

For a job that matters, give it to two agents. Ganger puts the results side by side with the size of the change, each agent's last test run, time and tokens. When the test results differ, it marks the better one.

<img src="docs/assets/compare.webp" alt="Claude Code and Codex attempting the same job, compared side by side" width="100%">

#### Go back to any point

In a git project, Ganger saves a checkpoint before a job starts and after each turn that changes files. Step back to an earlier one and steer it a different way. The conversation stays.

<img src="docs/assets/job-detail.webp" alt="A job's time, tokens, permissions and checkpoints" width="100%">

#### Look back at past jobs

**Jobs** lists what Ganger has run, with the outcome, the size of the change and the tokens used. Search looks through titles, conversations and the names of changed files. Jobs you throw away are deleted after a day and other finished jobs after about six months, unless you change that in Settings.

<img src="docs/assets/jobs.webp" alt="The job history with outcomes, changes and tokens" width="100%">

### Stay in control

#### Decide what each agent may do

Set editing files, running commands, installing packages, committing and pushing to **Allow**, **Ask first** or **Never**, for all new jobs or just one. When an agent asks, you get a card showing the exact command or file. This relies on the agent asking, and some ask less than others.

<img src="docs/assets/permission.webp" alt="An agent asking to install a package, with Allow once, Always for this job and Deny" width="100%">

#### Decide where they can connect

In the sandbox, agents reach the addresses on your list and nothing else. When one tries somewhere new, Ganger stops it and asks you. The command waits up to a minute for your answer, and no agent in the sandbox can answer for you.

<img src="docs/assets/address.webp" alt="Ganger asking whether an agent may reach an address that isn't on the list" width="100%">

Addresses refused today are listed, with the time and the job or terminal that tried them.

<img src="docs/assets/blocked.webp" alt="A list of three addresses blocked today, each with an Allow button" width="100%">

#### Never run a plan dry

See how much of your Claude, ChatGPT and other plans you've used. Planned jobs pause at the level you choose, then wait or move to a fallback agent. Each job also stops at a time or token limit, so nothing runs all night by accident. A job isn't stopped while it waits for your answer, but the wait counts towards its time limit.

<table>
  <tr>
    <td width="50%"><img src="docs/assets/usage.webp" alt="Claude and Codex plan limits in a popover"></td>
    <td width="50%"><img src="docs/assets/permissions.webp" alt="The Permissions and limits page"></td>
  </tr>
</table>

#### Get told, then act on the spot

Desktop notifications say when a job needs you or is ready. Answer, approve or merge from the notification itself. Quiet hours hold them back, and can hold scheduled jobs too. Ganger has to be running for desktop notifications.

<img src="docs/assets/notification.webp" alt="A desktop notification saying Move to Node 22 needs you, with the question and a button for each answer" width="100%">

<img src="docs/assets/notifications.webp" alt="The Notifications page with quiet hours" width="100%">

### Just talk to it

#### Chats, for when it isn't a job yet

Ask a question about your code without putting anything on the board. If it turns into real work, press **Make it a job** and the conversation comes with it.

<img src="docs/assets/chat.webp" alt="A chat about a slow price list, with a Make it a job button" width="100%">

#### Tabs and split view

Keep chats and jobs from any project open in tabs. Rename them, pin them, or put two side by side. They're all back where you left them after a restart.

<img src="docs/assets/tabs.webp" alt="A chat and a running job side by side in split view" width="100%">

#### Your Claude Code setup

Your slash commands, hooks, status line, output styles and MCP servers work here too, including your claude.ai connectors. Start a line with `!` to run a shell command.

For Claude Code, **Open in Terminal** carries on the same conversation in its own terminal, and **Bring it back** returns it to Ganger. Sessions you started in a terminal show up under Chats, ready to pick up.

#### Everything by keyboard

**Ctrl K** finds any job, answers a waiting agent, plans a goal or jumps to a setting. You can change the shortcuts.

<img src="docs/assets/palette.webp" alt="The command palette finding jobs and actions" width="100%">

### Make it yours

#### Three looks

**Wild** is the one in most of these pictures. **Terminal** looks like Claude Code in a terminal, with links, pictures, approvals and changes that still work. **Chat** is one calm column. Press **Ctrl Shift L** to switch without losing your place, or give a single tab its own look.

<table>
  <tr>
    <td width="50%"><img src="docs/assets/terminal.webp" alt="The Terminal look in Wild night colours"></td>
    <td width="50%"><img src="docs/assets/phosphor.webp" alt="The Terminal look in green Phosphor colours"></td>
  </tr>
  <tr>
    <td><img src="docs/assets/look-chat.webp" alt="The Chat look, one centred column"></td>
    <td><img src="docs/assets/appearance.webp" alt="The Appearance and keys page"></td>
  </tr>
</table>

#### Light and dark

Ganger follows your desktop, or you can choose.

<img src="docs/assets/light.webp" alt="The board in light mode" width="100%">

#### Plugins and the command line

Add panels, commands, themes and more with plugins you write or install from a source you type in. Plugins run with your full access, outside the sandbox, so add only code you trust. The `ganger` command starts, follows, answers and stops agents from a terminal or a script.

### Away from the desk

Both of these are off until you turn on **Your phone and other PCs** in Settings. There's no relay. Devices talk straight to each other over your home network or your own VPN (Tailscale or WireGuard), encrypted end to end.

#### Your phone

With Wild OS Link on Android, turn on Ganger under your PC's name. See the board, read a job's chat and changes, try its preview, answer questions, start jobs, review and merge. Questions arrive as notifications even when the app is closed. Merging asks for your fingerprint, which you can switch off, and always allowing an address asks every time.

<img src="docs/assets/phone.webp" alt="Three phone screens showing the board with two questions, a job's chat, and a review with the changes and Approve and merge" width="100%">

#### Your desktop and laptop

Link two Wild OS PCs and they share one board. Start a job on the desktop, move it to the laptop, and it carries on with its conversation, commits and uncommitted files. Files git ignores stay behind, apart from settings files such as `.env`. A job only ever runs on one PC at a time, and if both copies moved on while apart, Ganger keeps both and asks you to pick. Agent sign-ins are never copied. Moving works with Claude Code, Codex and Gemini.

This one is new, so it has its own switch. Create an empty file called `linked-pcs` in Ganger's data folder (`~/.ganger` unless you changed it) on both PCs, then restart Ganger.

## Nothing calls home

Most agent managers come with a cloud attached. Ganger has none.

|                                  | Ganger                                       |
| -------------------------------- | -------------------------------------------- |
| Account                          | None                                         |
| Usage tracking and crash reports | None                                         |
| Relay or hosted web app          | None                                         |
| Update checks                    | None. Updates come through the Wild OS Store |
| Plugin registry                  | None by default                              |
| Where your work is kept          | On your PC                                   |

The only traffic is what your agents need to work, checks of your plan limits and what you ask for. On Linux, agents are held to that. They and job terminals run in a Bubblewrap sandbox with no network of their own. The one way out is Ganger's proxy, which checks every request against your list. They can write only to their job folder, the project's git data, temporary files, and agents' settings and caches. Your SSH keys and the profiles of common browsers are hidden from them.

<img src="docs/assets/network.webp" alt="The Network page with each allowed address, what it's for and how often it was used today" width="100%">

**Where it stops.** Anything reachable through a Unix socket, such as Docker or D-Bus, can still be reached from the sandbox. OpenCode's server runs outside it for now, and so do your project's setup script and any plugins. Where Bubblewrap can't run, agents are only asked to use the proxy, and the Network page tells you blocking is off. The engineering detail is in [`GANGER.md`](GANGER.md).

## Works with the agents you already have

Ganger uses each agent's own sign-in, so you keep the plans you have and pay nobody else.

|                    |                                                                                                                                                              |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Coding agents**  | Claude Code, Codex, Gemini CLI, Grok, OpenCode, Cursor, GitHub Copilot, Kimi, Kiro, Trae, Pi, Amp, and any other agent that speaks the Agent Client Protocol |
| **API keys**       | Any service with OpenAI's Responses API, such as OpenRouter. Needs Codex installed                                                                           |
| **On your own PC** | Ollama and LM Studio, with the model running on your PC. Needs Codex installed                                                                               |

Choose who plans, who works, who reviews and who handles quick tasks such as commit messages. Change it for any job. Keys are kept in the system keyring, or in a file only you can read if your desktop has no keyring.

<img src="docs/assets/connections.webp" alt="The Connections page with signed-in agents, local models and who does what" width="100%">

## Install

On [Wild OS](https://github.com/wildorigins/wildos), open the **Store**, go to the Wild OS section and install **Ganger**. Updates come through the Store too.

Ganger is also built as a `.deb`. On other Debian-based systems you can build it from source, though the sandbox and updates are designed around Wild OS.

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

| Package                                | What it is                                                              |
| -------------------------------------- | ----------------------------------------------------------------------- |
| `packages/server`                      | The daemon, which runs the agents, the queue, the proxy and the sandbox |
| `packages/app`                         | The interface                                                           |
| `packages/desktop`                     | The desktop app                                                         |
| `packages/cli`                         | The `ganger` command                                                    |
| `packages/client`, `packages/protocol` | How they all talk to each other                                         |
| `packages/secure-channel`              | The encrypted channel to paired devices                                 |
| `packages/plugin`, `plugins`           | The plugin SDK and built-in plugins                                     |

Engineering notes are in [`docs/`](docs). Start with `docs/architecture.md` and `docs/development.md`.

## Licence

Free and open source under the [Apache 2.0 licence](LICENSE). Ganger began as a fork of another Apache 2.0 project, credited in [`NOTICE`](NOTICE).

<sub>Made by Wild Origins for [Wild OS](https://github.com/wildorigins/wildos). Agent names and logos belong to their owners, and Ganger isn't affiliated with any of them. The pictures show the real app with sample projects.</sub>
