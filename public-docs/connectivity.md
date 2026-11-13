---
title: Connectivity
description: Connect a Ganger client to your daemon through SSH, your home network, or your own VPN.
nav: Connectivity
order: 4
category: Getting started
---

# Connectivity

Your Ganger app connects to the daemon running on your computer or server. Ganger Desktop and the CLI can tunnel through SSH. Phones and other PCs pair with the daemon and connect to it directly, on your home network or over your own VPN.

Every connection from another device uses the encrypted channel, end-to-end encrypted and pinned to the daemon key in the pairing link. Plain WebSocket sessions, the HTTP API, MCP and service previews answer this PC only, so another device that skips pairing is refused.

- [SSH](#ssh)
- [Home network](#home-network)
- [Tailscale or another VPN](#tailscale-or-another-vpn)

## SSH

SSH transport connects to an existing daemon through your local OpenSSH client. It does not install, start, or configure Ganger on the remote host.

Before connecting:

1. Start the Ganger daemon on the remote host.
2. Confirm `ssh user@host` works with a key or SSH agent. Ganger uses non-interactive SSH and follows your OpenSSH config.

The CLI accepts an SSH URI as its host:

```bash
ganger --host ssh://user@host ls -a
```

The daemon is expected at `127.0.0.1:6767` on the remote host. The port in the SSH URL is the SSH server port:

```bash
ganger --host ssh://user@host:2222 ls -a
```

Set a different remote daemon port with `daemonPort`:

```bash
ganger --host 'ssh://user@host?daemonPort=7777' ls -a
```

Put `--host` before the command. `ganger daemon status` observes the default local home; use `ganger --host ssh://user@host daemon status` to query a remote daemon. `ganger --host ssh://user@host run --cwd /path/on/remote ...` requires a working directory that exists on the remote host.

In Ganger Desktop, open **Settings → Add host → Remote SSH** and enter the same `ssh://` destination, including `:port` or `?daemonPort=` when those differ from the defaults.

If the remote daemon has a password, enter it in **Daemon password**; it is stored with the host and sent on every connection, the same as a direct connection's password. SSH login itself stays key-based — Ganger never prompts for an SSH password.

## Home network

The daemon listens on this PC only until you open it to your home network. Nothing leaves your network: the phone connects straight to the daemon.

### Open the daemon to your home network

Run:

```bash
ganger daemon pair --home-network
```

This sets `daemon.listen` to `0.0.0.0:<port>`, keeping your port. Restart the daemon to apply it:

```bash
ganger daemon restart
```

If Ganger Desktop manages the daemon, use **Settings → your host → Overview → Restart daemon**.

### Pair your phone

1. Open **Settings → your host → Pair a device** in Ganger Desktop, or run `ganger daemon pair`.
2. Scan the QR code with Ganger on your phone, or copy the pairing link (`http://<this PC>:<port>/#offer=...`) and choose **Paste pairing link** in the phone app.

Treat the pairing link like a password. Anyone who can reach this PC and has the link can use the daemon.

## Tailscale or another VPN

These steps use Tailscale; any VPN you run yourself, such as WireGuard, works the same way with its own address. Install [Tailscale](https://tailscale.com/download) on the daemon machine and your phone. Sign in to the same tailnet on both devices.

### 1. Find the daemon machine's Tailscale IP

Run this on the daemon machine:

```bash
tailscale ip -4
```

Copy the address it prints. The example below uses `100.101.102.103`.

### 2. Configure the daemon

Open `~/.ganger/config.json` and set `daemon.listen` to the Tailscale IP:

```json
{
  "version": 1,
  "daemon": {
    "listen": "100.101.102.103:6767"
  }
}
```

Keep the other settings already in the file. If it has a `daemon` object, add `listen` inside that object.

To restrict access with a password, see [Password authentication](configuration.md#password-authentication).

Restart the daemon:

```bash
ganger daemon restart
```

If Ganger Desktop manages the daemon, use **Settings → your host → Overview → Restart daemon**.

### 3. Pair the phone app

1. Connect Tailscale on your phone.
2. On the daemon machine, run `ganger daemon pair`, or open **Settings → your host → Pair a device** in Ganger Desktop. The pairing link now carries the Tailscale address.
3. Scan the QR code with Ganger on your phone, or choose **Paste pairing link** and paste the link.

## Troubleshooting

- **SSH authentication failed:** Run `ssh user@host` in a terminal and fix the key, agent, host key, or `~/.ssh/config` entry there. Ganger does not prompt for SSH passwords.
- **SSH connects but Ganger is refused:** Run `ganger daemon status` on the remote host. SSH transport does not start the daemon.
- **SSH connects but Ganger reports "Password required":** The remote daemon is password-protected. Remove the SSH connection from the host and add it again, this time entering the daemon password in **Daemon password**.
- **Connection timed out:** Check that both devices are on the same home network, or that Tailscale is connected on both, and that the daemon listens on that network's address.
- **"Only this PC can use this address":** The device connected without pairing. Pair it with the pairing link instead.
- **Nothing to pair with:** The daemon listens on this PC only. Run `ganger daemon pair --home-network`, or set `daemon.listen` to your VPN address, then restart the daemon.
- **Connection refused:** Run `ganger daemon status` and confirm the daemon is running on the configured IP and port.
- **Config change has no effect:** Run `ganger reload`. `daemon.listen` is a startup setting, so restart when the command reports it.
