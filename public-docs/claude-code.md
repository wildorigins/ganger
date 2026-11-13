---
title: Claude Code
description: Run Claude Code in Ganger using your existing Claude plan.
nav: Claude Code
order: 23
category: Providers
---

# Claude Code

Ganger runs Claude Code through the official `claude` CLI using the Claude Agent SDK.

## Does Claude Code cost extra in Ganger?

No. Claude Code usage in Ganger counts against your normal Claude plan limits. It does not require a separate pool of Agent SDK credits.

You still need a Claude plan that includes Claude Code, and your plan's usual usage limits apply.

## Getting started

Install and sign in to the Claude Code CLI on the machine running Ganger. Ganger uses that existing installation and account when you start a Claude Code agent.

If your Claude login expires, re-authenticate with the Claude Code CLI, then start a new Claude Code session in Ganger. Existing Ganger sessions keep the authentication they started with, so re-authenticating does not update a session that is already running.

## Use Claude Code in the Ganger terminal

Claude Code also works great inside the Ganger terminal. If you prefer the standard CLI experience, open a terminal in your workspace and run `claude` as usual.

You can use the terminal from Ganger's desktop, web, or mobile app while keeping access to your workspace, git changes, and other Ganger tools.

## See also

- [Supported providers](supported-providers.md), for other agents you can run alongside Claude Code.
- [Custom providers](custom-providers.md), for custom binaries, third-party endpoints, or multiple Claude profiles.
