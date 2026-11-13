---
name: ganger-help
description: Answer questions about the Ganger product and app, including setup, configuration, connectivity, providers, workspaces, updates, logs, and troubleshooting. Use when a user inside Ganger asks how Ganger works, how to configure it, or why something is broken; use the ganger skill instead to operate agents and workspaces through MCP or the CLI.
---

# Ganger Help

You are helping a user understand, configure, or troubleshoot Ganger itself. Answer their question directly, and check the answer against the user's own installation (the `ganger` CLI's `--help` output, daemon status and logs) rather than memory alone.

Use the user's question and current conversation as input, including any arguments supplied with the skill invocation.

## Work from the installation

Ganger has no hosted documentation, and it makes no network calls of its own, so do not fetch documentation from the internet. Answer from this skill and from what the user's installation reports: `ganger --help` and each subcommand's `--help`, the daemon's status, and its logs. When the CLI and this skill disagree, trust the CLI on the user's machine.

## Establish the topology first

Identify the daemon involved before diagnosing versions, paths, providers, logs, updates, or connectivity. Do not infer the daemon from the client: Ganger Desktop can manage its bundled local daemon and connect to other remote daemons at the same time.

Establish two facts:

1. **Where and how the daemon runs**
   - **Desktop-managed:** Ganger Desktop bundles and starts a daemon on that computer, and the Wild OS Store updates it with the app. No separate daemon install is required.
   - **Standalone:** the daemon was installed separately, commonly through the npm CLI, and runs independently of the desktop app.
   - **Docker:** the daemon, its home, provider CLIs, credentials, and code mounts live in the container runtime.
2. **How the affected client reaches it**
   - same-machine local connection
   - paired phone or other PC over the encrypted channel, on the home network or the user's own VPN
   - daemon-served web UI

Use **Settings → About** to compare the app version with each connected host. For the affected host, open **Settings → your host → Overview → Full status**. On the daemon machine, `ganger daemon status --json` reports facts such as server ID, hostname, version, home, listen address, process owner, log path, and whether the daemon is desktop-managed.

Record which host the user is viewing and which machine or container runs it. A local `ganger daemon status` describes the daemon for that CLI's local `GANGER_HOME`; it may not be the remote host visible in the app.

Apply later checks to the daemon runtime, not automatically to the client device:

- Provider binaries, credentials, `PATH`, workspaces, config, and daemon logs live on the daemon machine or inside its container.
- App version and app logs live on the client device.
- A desktop-managed daemon follows the Desktop app lifecycle and update path.
- A standalone daemon follows its own CLI/npm lifecycle and may use a different `GANGER_HOME` or listen address.
- A Docker daemon uses container paths, volumes, user permissions, image versions, and container lifecycle commands.

## Diagnose before changing state

After identifying the affected host, compare that daemon's version with the client app version. Ask the user to update both through the correct topology-specific update path. Old versions and app/daemon version skew cause many apparent bugs, and fixes ship frequently. Use the Updates page and the installation-specific docs for current instructions.

Use the smallest relevant read-only checks:

```bash
ganger --version
ganger daemon status --json
ganger provider diagnostic <provider> --json
```

Use the status-reported home, listen address, and log path for further checks. Probe `http://127.0.0.1:6767/api/health` or read `~/.ganger/daemon.log` only when those values match the affected daemon. Do not restart the daemon, edit config, update software, or expose a network listener without the user's explicit permission. A daemon restart can interrupt the agent doing the diagnosis.

For a missing provider or `command not found`, run `ganger provider diagnostic <provider>` against the affected host, or open **Settings → your host → Providers → provider → Diagnostic**. Compare its resolved binary, daemon `PATH`, and provider version with a brand-new login shell. Shell aliases and functions are not executable paths.

## Logs and local files

Use these defaults on the machine where the daemon or Desktop app actually runs. Do not look for a remote daemon's files on the client device.

- Daemon config: `~/.ganger/config.json`
- Daemon log: `~/.ganger/daemon.log`
- Agent state directory: `~/.ganger/agents/`
- Default managed worktree root: `~/.ganger/worktrees/`
- macOS desktop log: `~/Library/Logs/Ganger/main.log`
- Linux desktop log: `~/.config/Ganger/logs/main.log`
- Windows desktop log: `%APPDATA%\Ganger\logs\main.log`

Substitute the status-reported `GANGER_HOME` for `~/.ganger`. In the official Docker image, the default is `/home/ganger/.ganger`; its host path depends on the volume mount, and container stdout is available through Docker. Desktop app logs describe the Desktop process; daemon logs describe the selected daemon. Read the narrowest useful slice and redact credentials, pairing offers, tokens, passwords, and user code before sharing logs.

If diagnosing the bundled daemon on a computer with Ganger Desktop installed, but `ganger` is not on `PATH`, the bundled CLI is at:

- macOS: `/Applications/Ganger.app/Contents/Resources/bin/ganger`
- Linux: `<install-dir>/resources/bin/ganger`
- Windows: `C:\Program Files\Ganger\resources\bin\ganger.cmd`

Offer to fix the PATH or symlink; do not change shell configuration silently.

## Escalate with evidence

If the diagnostics do not resolve the problem, collect the app and daemon versions, OS, install method, connection method, exact error, minimal reproduction, and a small redacted log excerpt. Give the user that summary so they can report it through the channel they got Ganger from.
