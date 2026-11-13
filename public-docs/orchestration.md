---
title: Orchestration
description: Coordinate agents across providers and machines, delegate work, and keep tasks moving with schedules and heartbeats.
nav: Overview
order: 30
category: Orchestration
---

# Orchestration

Ganger lets your coding agents coordinate other agents, split work across providers and machines, and keep tasks moving automatically.

You can also start and supervise each task yourself in the desktop app. [Run parallel tasks in separate worktrees](parallel-development.md), inspect their diffs, and test each app in a terminal and browser before choosing what to merge.

## What your agents can do

- **Choose providers and models:** launch other agents using any provider and model configured on the host.
- **Delegate and parallelize:** split research, implementation, and review between agents, including agents from different providers.
- **Communicate with each other:** agents can [send prompts to other agents by ID](orchestration-workflows.md#send-a-prompt-to-another-agent) to ask questions, share findings, or request work.
- **Coordinate ongoing work:** check progress, stop tasks, and collect results.
- **Create workspaces and worktrees:** give independent changes their own [working directories](worktrees/index.md).
- **Work across machines:** use the [CLI](cli.md#connecting-to-a-remote-daemon) to launch and manage agents on another reachable Ganger host.
- **Choose by specialty:** use [agent profiles](agent-profiles.md) and their notes to select settings for UI work, planning, or reviews.
- **Create schedules:** run a prompt in a new agent at [specified times](schedules.md).
- **Create heartbeats:** prompt the same agent periodically to [continue its task](orchestration-workflows.md#keep-an-agent-working-with-a-heartbeat).

## Get started

Use built-in Ganger tools or the CLI. Both let an agent launch and coordinate workers.

### Built-in Ganger tools (MCP)

Enable Ganger tools so agents running inside Ganger can manage agents and workspaces on their host directly.

1. Open **Settings → your host → Agents**.
2. Turn on **Enable Ganger tools**. Tool injection is off by default.
3. Start a new agent, or reload an existing agent so it receives the tools.
4. Ask:

> Use Ganger to launch a second agent to review this branch. Have it report potential bugs without changing files, then summarize its findings.

The worker appears in the **Subagents track** near the composer. Open it to follow the conversation. Your main agent receives a notification when the worker finishes, and you can keep talking while it works.

See the [MCP reference](mcp.md) for tool configuration and the full catalog. [Orchestration skills](skills.md) are optional reusable workflows.

### CLI

Agents with shell access can also use the Ganger CLI. This route does not require enabling tool injection. With Ganger installed, a running host, and Codex configured:

```bash
ganger run --provider codex --no-wait \
  "Review this branch without changing files"
ganger ls -a
```

The first command starts a worker and returns immediately; the second lists archived and background agents as well. When a Ganger agent runs the command, the worker becomes its subagent in the same workspace. From your own terminal, it starts in a new local workspace.

See the [CLI reference](cli.md) for follow-ups, output, worktrees, and remote hosts.

## Pick settings once with profiles

Save a provider, model, thinking level, mode, and available feature settings as an **agent profile**, then select it in one click when creating an agent.

Add **When to use** notes so an orchestrating agent can choose a profile for the task: UI work, planning, or independent review. [Create profiles and write delegation notes](agent-profiles.md).

## Go further

- [Delegate implementation and get an independent review](orchestration-workflows.md#implement-then-review).
- [Run parallel changes in separate worktrees](orchestration-workflows.md#parallelize-edits-without-collisions).
- [Coordinate work on another machine](orchestration-workflows.md#work-on-another-machine).
- [Create recurring jobs](schedules.md) or [continue a task with a heartbeat](orchestration-workflows.md#keep-an-agent-working-with-a-heartbeat).
- [Install reusable orchestration skills](skills.md).
