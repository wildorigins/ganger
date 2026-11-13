---
title: Getting started
description: Install Ganger and start running coding agents on your own machines.
nav: Getting started
order: 1
category: Getting started
---

# Getting started

Ganger is an agentic development environment for running coding agents, editing files, reviewing changes, and testing your work. Agents run on your machines; desktop, mobile, web, and CLI clients let you work from this PC, your phone, or another PC on your home network or VPN. Choose how to install it below.

## Desktop app (recommended)

Install Ganger from the Wild OS Store. Open it and you're done.

The desktop app bundles its own daemon and starts it automatically, no separate install required. On first launch you'll see a brief startup screen, then connect from your phone using **Settings → your host → Pair a device** once the daemon is open to your home network (see [Connectivity](connectivity.md)).

## Server / CLI

For headless machines, dev boxes, or any setup where you want the daemon running without the desktop UI:

```bash
npm install -g @ganger/cli
ganger
```

Ganger starts the daemon locally on this PC only. To pair a phone, run `ganger onboard --home-network` (or `ganger daemon pair --home-network` and restart the daemon), then scan the pairing QR code. Over your own VPN, set `daemon.listen` to the VPN address instead.

The daemon can also serve the browser web app itself, so you can use the full UI in a browser on this PC. See [Self-hosting the web UI](web-ui.md).

Configuration and local state live under `GANGER_HOME` (defaults to `~/.ganger`).

## Docker

For servers, dev boxes, NAS devices, or homelab hosts, build the image from `docker/` and run it:

```bash
docker build -f docker/base/Dockerfile -t ganger:local .
docker run -d --name ganger \
  -p 6767:6767 \
  -e GANGER_PASSWORD=change-me \
  -v "$PWD/ganger-home:/home/ganger" \
  -v "$PWD:/workspace" \
  ganger:local
```

The daemon answers plain HTTP and WebSocket requests only from loopback, and requests through a published port arrive from Docker's network, so read [Docker](docker.md) before relying on the port.

The image runs the daemon and serves the bundled web UI. It does not bundle agent CLIs, so extend it with the agents you use. See [Docker](docker.md) for Compose, reverse proxy, agent install, and security examples.

## Where next

- [Run parallel tasks](parallel-development.md), use separate worktrees, review diffs, and test changes in the desktop app.
- [Connectivity](connectivity.md), pair your phone on your home network or over your own VPN.
- [Docker](docker.md), run the daemon and bundled web UI in a container.
- [Workspaces](workspaces.md), the project, workspace, and session model Ganger is built around.
- [Providers](providers.md), what a provider is and how Ganger wraps existing CLIs.
- [Orchestration](orchestration.md), let one agent delegate work to other providers and models.
- [Plugins](plugins/index.md), add trusted local surfaces, sidebar actions, daemon behavior, and composer attachments.
- [CLI reference](cli.md), every command.
- [Self-hosting the web UI](web-ui.md), serve the browser app from your own daemon.

## Prerequisites

Ganger manages other agents, it doesn't ship one. Before it's useful, install at least one provider CLI yourself and make sure it works with your credentials. See [Supported providers](supported-providers.md) for the full list.

You'll also want the [GitHub CLI](https://cli.github.com/) (`gh`) installed and authenticated, Ganger uses it for PR-aware worktrees and a few orchestration features.
