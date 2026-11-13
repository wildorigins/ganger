# Ganger

Ganger is Wild Origins' app for running AI coding agents on Wild OS. It started as a fork of an Apache 2.0 project; `NOTICE` carries that credit and `LICENSE` its licence, as the licence requires.

The rule: **Ganger makes no network calls of its own.** The only traffic is what the user's agents need (for example Claude Code to Anthropic, Codex to OpenAI, git to GitHub) and what the user explicitly asks for, and every address is on a list the user controls.

Design: section 19 of the WildOS Desktop canvas (boards 19.1 to 19.7).

## How it differs from where it started

| What               | Now                                                                                                                                                                                                                                                                                                                                 |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Other devices      | Phones and other PCs connect straight to this PC over the home network or the user's own VPN, only over the encrypted channel (`/ws?channel=secure`, Noise, pinned to the key from the pairing link, protected mode only). Plain WebSocket sessions, the HTTP API, MCP and service previews answer this PC alone. There is no relay |
| Pairing links      | `http://<this PC>:<port>/#offer=...` (offer v3: this PC's addresses and its key). Empty while the daemon listens on this PC only                                                                                                                                                                                                    |
| Encryption code    | `packages/secure-channel`                                                                                                                                                                                                                                                                                                           |
| Hosted services    | None: no hub, no hosted web app, no default plugin registry, no push service                                                                                                                                                                                                                                                        |
| Updates            | From the Wild OS Store. The app has no updater, no release channel and no update feed (`publish: null`)                                                                                                                                                                                                                             |
| Changelog          | Bundled with the app at build time (`npm run build:changelog` in `packages/app`; a test fails if it drifts from `CHANGELOG.md`)                                                                                                                                                                                                     |
| Plugins            | A short `owner/name` is refused unless the user configures a registry; local folders and sources the user types work                                                                                                                                                                                                                |
| Notifications      | Local only, while the app is open                                                                                                                                                                                                                                                                                                   |
| Background traffic | None by default: Refresh fetches git remotes; pull request and CI polling only with archive-after-merge on; usage meters off until turned on; voice models download on click; remote markdown images load on click; no remote avatars; no spellcheck dictionary downloads on Linux                                                  |
| Name               | Ganger everywhere: the `ganger` command, `~/.ganger`, `GANGER_*` variables, `@ganger/*` packages, the desktop app `io.wildos.ganger` with the `wildos-ganger` icon                                                                                                                                                                  |

Phone access: the Network page's "Your phone and other PCs" switch (`daemon.network.set_device_access`) moves the running daemon to `127.0.0.1`, `0.0.0.0` or the VPN address on the same port and saves it as `daemon.listen`. No restart: sessions on this PC stay connected, and connections from other devices the new address no longer accepts are closed. On a VPN address the daemon also keeps listening on `127.0.0.1`, because the HTTP API, MCP and plain sessions answer loopback only. A `--listen` flag or `GANGER_LISTEN` locks the switch. `ganger daemon pair --home-network` still edits the config for a daemon that is not running.

## Still to do

1. Check the built app's traffic at runtime (a VM with outbound connections logged), to catch what libraries and the agents' own CLIs do by themselves.
2. Model lists: when the app connects, the daemon starts the provider CLIs to list models; those CLIs talk to their vendors. Decide whether that should wait for first use.
3. The this-PC rule trusts the socket's address. A reverse proxy or tunnel running on the same PC (nginx, Caddy, `tailscale serve`, `cloudflared`) makes outside traffic look local and gets past it. Docker's published port has the opposite problem: requests arrive from Docker's network and are refused. Decide how both should work.

## Then the product

Build the new interface from the canvas boards, in this order: Board, Planner, Job view, Connections, Network, light mode.
