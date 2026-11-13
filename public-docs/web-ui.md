---
title: Self-hosting the web UI
description: Serve the Ganger web app from your own daemon and use it in a browser on this PC.
nav: Web UI
order: 6
category: Getting started
---

# Self-hosting the web UI

Ganger's daemon can serve the browser web app itself, from the same address it already uses for the API. Point a browser on this PC at your daemon and you get the full UI, connected to your own agents.

The web app ships inside the daemon package, so the UI you serve always matches your daemon version. There's no separate build to keep in sync and no UI-vs-daemon version skew to manage.

## Enable it

The bundled web UI is off by default. Save the setting, then start the daemon:

```bash
ganger daemon config set features.webUi.enabled true
ganger daemon start
```

Or run a foreground deployment with an environment variable:

```bash
GANGER_WEB_UI_ENABLED=true ganger daemon run
```

Or persist it in `config.json` so it survives restarts:

```json
{
  "features": {
    "webUi": {
      "enabled": true
    }
  }
}
```

Then open the daemon's address in a browser:

```
http://localhost:6767/
```

## How the connection works

The page is served from the same origin as the daemon's API and WebSocket. When you open it, the app automatically connects back to that same origin, so you usually skip the "Add Host" step entirely, open `http://localhost:6767/` and you're looking at your agents.

The same HTTP server keeps serving the API (`/api/*`), MCP (`/mcp/*`), service-proxy routes, and the WebSocket upgrade. Only the static files are new. To point the served UI at a _different_ daemon, add that daemon as a host from the UI as usual.

## This PC only

The daemon serves the web UI, its API and plain WebSocket sessions to this PC only. A browser on another device gets a 403, even when the daemon listens on your home network: other devices may only open the encrypted channel, which the phone app and other paired Ganger clients use. To work from your phone, pair it instead (see [Connectivity](connectivity.md)).

## Security

- **Set a password** if other local users or processes on this PC should not reach your agents. See [password authentication](configuration.md#password-authentication).
- **Review your host allowlist** if you open the UI under a name other than `localhost`. See [DNS rebinding protection](security.md#dns-rebinding-protection).

For the full threat model and DNS-rebinding details, see [Security](security.md).

## Troubleshooting

- **Blank page or 404 at `/`.** The web UI isn't enabled. Enable it as above and confirm with `ganger daemon status` that it's the daemon you're hitting.
- **"Only this PC can use this address".** You opened the UI from another device. Use the phone app and pair it instead.
- **`403 Invalid Host header`.** The name you used isn't in the allowlist. Add it with `--hostnames` or `daemon.hostnames`, see [DNS rebinding protection](security.md#dns-rebinding-protection).

## See also

- [Security](security.md), connection methods, the encrypted channel, password auth, host allowlist.
- [Configuration](configuration.md), `config.json`, environment variables, and CLI overrides.
- [CLI](cli.md), the `ganger daemon` commands.
