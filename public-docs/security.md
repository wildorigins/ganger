---
title: Security
description: "Security model for Ganger: architecture overview, connection methods, the encrypted channel, and best practices."
nav: Security
order: 5
category: Getting started
---

# Security

Ganger follows a client-server architecture, similar to Docker. The daemon runs on your machine and manages your coding agents. Clients (the mobile app, CLI, or web interface) connect to the daemon to monitor and control those agents.

Your code never leaves your machine. Ganger makes no network calls of its own: the only traffic is what your agents need, and devices reach the daemon directly, never through a Ganger server.

## Architecture

The Ganger daemon can run anywhere you want to execute agents: your laptop, a Mac Mini, a VPS, or a Docker container. The daemon listens for connections and manages agent lifecycles.

Clients connect to the daemon over WebSocket in one of two ways:

- **This PC**, The CLI, Ganger Desktop and the web UI on the same machine connect over loopback, a Unix socket, or a named pipe.
- **Paired devices**, Phones and other PCs connect directly over your home network or your own VPN, always through the encrypted channel.

Plain WebSocket sessions, the HTTP API, MCP and service previews answer this PC only. A request from another address gets a 403 unless it opens the encrypted channel.

## The encrypted channel

Phones and other PCs pair with the daemon and then connect to `/ws?channel=secure`. The daemon accepts nothing else from them.

### How it works

1. The daemon generates a persistent keypair and stores it in `$GANGER_HOME/daemon-keypair.json`
2. When you scan the QR code or open the pairing link (`http://<this PC>:<port>/#offer=...`), your device receives the daemon's public key and its addresses
3. The device opens a Noise `NK` handshake pinned to that key. The daemon will not accept any commands until the handshake completes
4. Every record after the handshake is encrypted and authenticated with per-record counters. Only protected mode is accepted

Anyone between your device and the daemon sees only IP addresses, timing and message sizes. Without the daemon's private key they cannot read the traffic, forge or modify messages, or replay old ones, and a device cannot be tricked into talking to a daemon whose key differs from the one in the pairing link.

### Trust model

The QR code or pairing link is the trust anchor. It contains the daemon's public key, which is required to establish the encrypted connection. Treat it like a password, don't share it publicly.

## Listening addresses

By default, the daemon listens on `127.0.0.1:6767` (this PC only). Nothing else can reach it, and there is nothing to pair with.

For home network and VPN setup instructions, see [Connectivity](connectivity.md).

### Socket file (CLI only)

For maximum isolation, you can configure the daemon to listen on a Unix socket file instead of a TCP port. This prevents any network access entirely, only processes on the same machine can connect. The CLI supports this mode, but the mobile app and web interface require a network connection.

### Home network

`ganger daemon pair --home-network` sets `daemon.listen` to `0.0.0.0:<port>` so devices on your network can pair. Restart the daemon to apply it. Other devices still get only the encrypted channel, but the port is reachable on every network this PC joins, including public Wi-Fi. Review your firewall rules and `hostnames` configuration, and consider binding to one address instead.

### VPN access

Use a VPN you run yourself, such as [Tailscale](https://tailscale.com) or WireGuard, when you want to reach the daemon outside your home network. Set `daemon.listen` to the VPN address, restart the daemon, and pair the device with the pairing link.

## DNS rebinding protection

**CORS is not a complete security boundary.** It controls which browser origins can make requests, but does not prevent a malicious website from resolving its domain to your local machine (DNS rebinding).

Ganger uses a host allowlist to validate the `Host` header on incoming requests. Requests with unrecognized hosts are rejected.

Configure via `daemon.hostnames` in `config.json`:

- Default (`[]`): allow `localhost`, `*.localhost`, and all IP addresses
- `['.example.com']`: allow `example.com` and any subdomain, plus defaults
- `true`: allow any host (not recommended)

## Password authentication

By default, anyone who can reach the daemon's listening address can connect. On localhost this is fine, only local processes have access. But if you bind to a network interface (e.g. your LAN IP or `0.0.0.0`), or if you don't fully trust your local network, you can require a password.

When a password is configured, all HTTP requests must include an `Authorization: Bearer <password>` header, and every WebSocket client must send the password when it connects. Paired devices send it inside the encrypted channel. Unauthenticated HTTP requests receive a `401 Unauthorized` response. Only the `/api/health` liveness endpoint is exempt, so that process supervisors and load balancers can probe without credentials.

If you enable the [bundled web UI](web-ui.md), its static files are also served without the password so the login screen can render. This is by design, the API and WebSocket still require authentication before any agent data is returned or any command runs. The web UI and its API answer this PC only.

The password is stored as a bcrypt hash in `config.json`, the daemon never stores it in plaintext. See [Configuration](configuration.md#password-authentication) for setup instructions.

### What password auth does and does not do

- **Does:** Prevents unauthorized clients from controlling your agents, even if they can reach the daemon over the network.
- **Does not:** Encrypt traffic. Password auth protects access, not confidentiality. Paired devices already get end-to-end encryption from the encrypted channel.

### When to use it

- You want to bind the daemon to a LAN or Tailscale address and restrict who can connect.
- You don't fully trust your local network (shared office, public Wi-Fi with a VPN, etc.).
- You're exposing the daemon via a reverse proxy and want an additional authentication layer.

## Docker self-hosting

The Docker image runs the daemon and bundled web UI in one container. It binds to `0.0.0.0:6767` inside the container. Requests through a published port arrive from Docker's network rather than loopback, so the daemon treats them as another device: only the encrypted channel answers them.

For Docker deployments:

- Set `GANGER_PASSWORD` before publishing the port to a LAN, VPN, or public address.
- Use HTTPS at your reverse proxy for browser access outside localhost.
- Set `GANGER_HOSTNAMES` for any DNS names you use to reach the container.
- Keep `/workspace` mounts scoped to repositories the agents should be able to read and write.
- Treat `/home/ganger` as sensitive, it can contain daemon state and provider credentials.

The image runs the daemon and launched agents as the non-root `ganger` user, but container user isolation is not a substitute for careful mounts. Agents can still access whatever code and credentials you mount into the container.

See [Docker](docker.md) for Compose and reverse proxy examples.

## Linux desktop sandbox

Ganger checks Chromium sandbox availability each time the desktop app launches on Linux. It keeps sandboxing enabled when user namespaces work or an installed sandbox helper is usable. The `.deb` and `.rpm` installers configure that helper.

AppImage and extracted tar archives launch with Chromium's sandbox disabled when neither is available. Use the `.deb` or `.rpm` package if you require Chromium process isolation. Passing `--no-sandbox` explicitly disables it.

Open **Settings → Diagnostics → App Diagnostics** to check the sandbox state and reason. The [desktop log](troubleshooting.md#reading-the-logs) records the same decision.

## Agent authentication

Ganger wraps agent CLIs (Claude Code, Codex, OpenCode, Muse Code) but does not manage their authentication. Each agent provider handles its own credentials:

- **Claude Code**, authenticates via Anthropic's OAuth flow, stored in `~/.claude/`
- **Codex**, uses your OpenAI API key or OAuth session
- **OpenCode**, configured via provider-specific API keys

Ganger never stores or transmits provider API keys. Agents run in your user context with your existing credentials.

## Recommendations

- **Pair devices** instead of exposing plain connections, the encrypted channel is end-to-end encrypted and pinned to your daemon's key
- **Treat the QR code like a password**, anyone with the pairing offer can connect to your daemon unless you also set a password
- **Set a password** if you bind to a network address, it prevents unauthorized clients from controlling your agents
- **Bind to one address when you can**, `0.0.0.0` makes the daemon's port reachable on every network this PC joins
- **Scope Docker mounts tightly**, agents can access mounted workspaces and provider credentials
- **Keep your daemon updated**, security improvements are released regularly
