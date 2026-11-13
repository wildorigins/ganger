---
title: Why Ganger?
description: A full agentic development environment for running coding agents, editing files, reviewing changes, and testing your work.
nav: Why Ganger?
order: 2
category: Getting started
---

# Why Ganger?

Ganger is a full agentic development environment. Run coding agents, edit files, review diffs and pull requests, and test your app with terminals and a built-in desktop browser. For agent-driven development, Ganger replaces your IDE: take a task from the first prompt through review and testing in one app.

## Develop in one workspace

Open the desktop app, choose a project and an agent, and start working. Keep the conversation, editor, terminal, diffs, and browser together in split panes. Run your app, inspect the result, and ask the agent for changes without leaving the workspace.

The desktop app is available on macOS, Windows, and Linux. It starts and manages its local daemon automatically.

## Run tasks in parallel

Give independent tasks their own worktrees and branches. Run several agents at once, inspect each diff, test each implementation, and choose what to merge. Use the same provider for every task or choose a different provider and model for each.

Configure [workspace scripts](worktrees/index.md#scripts-and-services) to start development servers with separate ports for each worktree. [Try the parallel development workflow](parallel-development.md).

## Use your agents and tools

Ganger runs the coding agents you already use, with your subscriptions, credentials, configuration, skills, and MCP servers. Your agents work with the files and tools on your machine. See [supported providers](supported-providers.md).

Dictate tasks or use [voice mode](voice.md). Speech-to-text and text-to-speech run locally by default, with cloud providers available in settings.

## Continue from another device

The daemon owns the running agents and workspaces. The desktop app connects to it locally; mobile, web, and CLI clients connect to the same environment. That separation lets you continue working from another device or run your environment on a server.

Use Ganger entirely on your laptop, or connect to another machine when you need it. The native iOS and Android app gives you agents, files, terminals, and diffs on your phone. The built-in browser runs in the desktop app. [Connect your devices](connectivity.md) directly, on your home network or your own VPN, over an end-to-end encrypted channel.

## Automate and extend your workflow

Give agents [Ganger tools](orchestration.md) to create worktrees, launch other agents, send prompts, and collect results. Use the [CLI](cli.md) or [TypeScript SDK](sdk/index.md) to automate agent and workspace operations.

[Plugins](plugins/index.md) add providers, workspace panels, commands, and workflows.

Ganger is open source under Apache-2.0, with no telemetry, tracking, or required Ganger account.
