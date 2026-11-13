# Ganger

Ganger is Wild Origins' own build of [Paseo](https://github.com/getpaseo/paseo) for running AI coding agents, with its own interface for Wild OS. See `NOTICE` for the credit and licence.

The rule for this fork: **Ganger makes no network calls of its own.** The only traffic is what the user's agents need (for example Claude Code to Anthropic, Codex to OpenAI, git to GitHub), and every address is on a list the user controls.

Design: section 19 of the WildOS Desktop canvas (boards 19.1 to 19.7).

## Done

| What | Before | Now |
| --- | --- | --- |
| Relay (`relay.paseo.sh`) | On unless config said otherwise | Off unless the user turns it on |
| Hosted web app (`app.paseo.sh`) talking to the daemon | Allowed by CORS | Not allowed |
| Desktop auto-update (`electron-updater`) | Checked and downloaded on its own | Never checks. Updates come from the Wild OS Store. `GANGER_ALLOW_UPDATE_CHECKS=1` re-enables it for testing only |
| Changelog | Fetched from GitHub on open | Not fetched |
| Phone push notifications | Sent through Expo's servers (`exp.host`) | Off. `GANGER_ALLOW_THIRD_PARTY_PUSH=1` re-enables it |

## Still to remove

Each of these is a separate commit, with tests passing before it is pushed.

1. Delete the relay package and every code path that dials it, then the relay settings in the app.
2. Delete the Hub (`hub.paseo.sh`): the CLI commands, the client and the server relationship code.
3. Pairing links: point them at this PC's own address on the local network instead of `app.paseo.sh`.
4. Plugin registry: drop the default `plugins.paseo.sh` source; local plugins only.
5. Bundle `CHANGELOG.md` with the app and read it locally.
6. Remove `electron-updater` and Expo push entirely once the Store packaging is in place.
7. Replace every remaining `paseo.sh` docs link with Ganger's own docs, and rename the app (window titles, icons, `.desktop` file, config folder `~/.ganger`).
8. Run the built app under OpenSnitch for a few days and confirm the only outbound connections are the ones on the Network list.

## Then the product

Build the new interface from the canvas boards, in this order: Board, Planner, Job view, Connections, Network, light mode.
