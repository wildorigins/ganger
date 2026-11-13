# Ganger

Ganger is Wild Origins' own build of [Paseo](https://github.com/getpaseo/paseo) for running AI coding agents, with its own interface for Wild OS. See `NOTICE` for the credit and licence.

The rule for this fork: **Ganger makes no network calls of its own.** The only traffic is what the user's agents need (for example Claude Code to Anthropic, Codex to OpenAI, git to GitHub), and every address is on a list the user controls.

Design: section 19 of the WildOS Desktop canvas (boards 19.1 to 19.7).

## Done

| What | Before | Now |
| --- | --- | --- |
| Relay (`relay.paseo.sh`) | Phones and other PCs connected through Paseo's hosted relay | Gone: the relay server, the daemon code that dialled it, relay connections, relay links (`relay://`, `#connect=`) and the relay settings |
| Pairing links | `https://app.paseo.sh/#offer=...`, a relay offer | `http://<this PC>:<port>/#offer=...`, offer v3 with this PC's addresses and its key. Empty while the daemon listens on this PC only |
| Other devices | Reached the daemon through the relay, or over plain WebSocket with a password | Only over the encrypted channel (`/ws?channel=secure`, Noise, pinned to the key from the pairing link, protected mode only). Plain WebSocket sessions, the HTTP API, MCP and service previews answer this PC alone |
| Encryption code | Inside the relay package | `packages/secure-channel` (`@getpaseo/secure-channel`) |
| Hosted web app (`app.paseo.sh`) talking to the daemon | Allowed by CORS | Not allowed |
| Desktop auto-update (`electron-updater`) | Checked and downloaded on its own | Gone: the updater, the release channel setting, the Updates section, the update and Rosetta callouts, and the update feed in the build (`publish: null`). Updates come from the Wild OS Store |
| Changelog | Fetched from GitHub on open | Bundled with the app at build time (`npm run build:changelog` in `packages/app`; a test fails if it drifts from `CHANGELOG.md`) |
| Plugin registry | A short `owner/name` was looked up on `plugins.paseo.sh` | No default registry. A short name is refused with a clear message; local folders and sources the user types still work |
| Phone push notifications | The app fetched an Expo push token and the daemon sent through Expo's servers (`exp.host`) | Gone at both ends. Notifications while the app is open are local and still work; a closed phone app gets nothing |
| Hub (`hub.paseo.sh`) | Daemons could enroll with Paseo's hosted Hub, which then ran agents on them | Gone: the `hub` CLI commands, the relationship and execution code, the Hub messages and permissions |
| Name | Paseo | Ganger: the product name in the app and CLI, the `ganger` command, `~/.ganger`, the desktop app (`io.wildos.ganger`, icon `wildos-ganger`). Internal package names (`@getpaseo/*`) and `PASEO_*` variables stay for now |

Phone access today: `ganger daemon pair --home-network` sets `daemon.listen` to `0.0.0.0:<port>`, then restart the daemon. Over a VPN, set `daemon.listen` to the VPN address. The Network board's "Your phone and other PCs" switch replaces this when the interface is built.

## Still to remove

Each of these is a separate commit, with tests passing before it is pushed.

1. `CHANGELOG.md` is still Paseo's history; start Ganger's own at its first release.
2. The Paseo docs (`docs/`, `public-docs/`, `packages/website`) still describe the relay, the Hub and paseo.sh. Delete or rewrite them when Ganger has docs of its own.
3. Check the built app's traffic at runtime (a VM with outbound connections logged) after the code audit, to catch what libraries do on their own.

## Then the product

Build the new interface from the canvas boards, in this order: Board, Planner, Job view, Connections, Network, light mode.
