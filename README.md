# Ganger

Ganger runs AI coding agents (Claude Code, Codex, OpenCode and others) on your own PC, plans work into jobs, and lets you check on them from your phone over your home network. It is part of Wild OS, made by Wild Origins.

Ganger sends nothing of its own: the only traffic is what your agents need and what you ask for. See `GANGER.md` for how that is enforced and what is still to do.

## Packages

- `packages/server`: the daemon. Agent lifecycle, the WebSocket API, the MCP server, the encrypted channel for other devices.
- `packages/app`: the app (Expo), used on the desktop, in a browser and on phones.
- `packages/desktop`: the Electron desktop app.
- `packages/cli`: the `ganger` command.
- `packages/client`: the client library the app and CLI use to talk to the daemon.
- `packages/protocol`: the wire messages shared by all of the above.
- `packages/secure-channel`: the encrypted channel (Noise) between the daemon and paired devices.
- `packages/plugin`, `plugins`, `plugin-examples`: the plugin SDK, the built-in plugins and examples.
- `packages/highlight`, `packages/expo-two-way-audio`: syntax highlighting and audio support.

## Development

```sh
npm install
npm run dev          # daemon on 127.0.0.1:6768
npm run dev:app      # daemon plus the app
npm run typecheck
npm run test
```

`docs/` holds the engineering notes; start with `docs/architecture.md` and `docs/development.md`.

## Licence

Apache 2.0. See `LICENSE` and `NOTICE`.
