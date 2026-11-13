---
title: CLI reference
description: "Ganger CLI reference: manage projects, workspaces, agents, plugins, scripts, schedules, daemons, and permissions from your terminal."
nav: CLI reference
order: 35
category: Orchestration
---

# CLI reference

The Ganger CLI lets you manage agents from your terminal. It's the same interface exposed by the daemon's API, so anything you can do in the app you can do from the command line.

> **Agent orchestration:** You can tell coding agents to use the Ganger CLI to spawn and manage other agents. Ganger recognizes the calling agent, so CLI-created workers get the same workspace and parent defaults as MCP-created workers.

## Quick reference

```bash
ganger run "fix the tests"            # Start an agent
ganger ls                             # List running agents
ganger attach <id>                    # Stream agent output
ganger send <id> "also fix linting"   # Send follow-up task
ganger logs <id>                      # View agent timeline
ganger stop <id>                      # Stop an agent
ganger usage                          # Show account quotas and balances
```

## Account usage

Show account quotas and balances from the host's usage sources. Usage sources are off by default because they contact your providers' accounts; turn them on with `ganger daemon config set daemon.usage.enabled true`.

```bash
ganger usage
ganger usage ls --refresh
ganger usage ls --agent <agent-id>
ganger usage inspect <report-id>
ganger usage inspect <report-id> --refresh
```

`ganger usage` is equivalent to `ganger usage ls`. The summary groups windows and balances by account, with report IDs, source and account labels, status, and fetch timestamps. Missing values appear as `-`; unavailable and failed reports include their reasons.

Copy the full report ID from the list into `inspect` to see reset times, balances and units, plan details, supplied forecasts, and login failures with recovery instructions. Report IDs require exact matches.

`--agent` selects the account quota associated with an agent. It does not measure that agent's token consumption or cost. Use the full agent ID, and do not combine `--agent` with `inspect`.

Queries use the host's five-minute cache when available. Add `--refresh` to bypass it. Use `--host` or `--home` to [select a daemon](#select-one-daemon). Hosts without usage-source support return an update message.

### Usage in scripts

```bash
ganger usage ls --json
ganger usage inspect <report-id> --json
ganger usage ls --quiet
```

List JSON is always an array, including `[]` when no reports are returned. Inspect JSON is one report entry. Each entry includes `id`, `sourceId`, `sourceLabel`, `account`, `fetchedAt`, and a nested `report`. Read `report.status` before accessing its data:

| Status        | Fields                                                                 |
| ------------- | ---------------------------------------------------------------------- |
| `available`   | `windows`, with optional `planLabel`, `balances`, and `details`        |
| `unavailable` | `problem`, describing expired or rejected credentials or missing quota |
| `error`       | `error`, the failure message                                           |

Entries may also include `loginErrors`. Structured output preserves numeric values and optional fields. Standard `--format yaml`, `--no-headers`, and `--no-color` options are supported; `--quiet` prints full report IDs.

A completed query exits with status `0`, including when individual reports are unavailable or failed. Connection or request failures, unsupported hosts, unknown report IDs, and conflicting selectors exit with status `1` and write the error to stderr. Human output says **No usage reports returned** for an empty result; this does not establish whether account discovery succeeded for every source.

## Connected hosts

`--host` selects the daemon whose saved connections you manage. Registrations use their
`registrationId`, not their label.

```sh
ganger --host localhost:6767 host add 'ssh://deploy@build-box' --label build-box --meta team=infra
ganger --host localhost:6767 host ls --json
ganger --host localhost:6767 host inspect hst_123
ganger --host localhost:6767 host update hst_123 --meta team=tools --remove-meta obsolete
ganger --host localhost:6767 host update hst_123 --connection 'ssh://deploy@new-address'
ganger --host localhost:6767 host disable hst_123
ganger --host localhost:6767 host enable hst_123
ganger --host localhost:6767 host rm hst_123
```

Add accepts TCP/host-and-port, `ws://`/`wss://`, local socket/pipe, SSH, and pairing links.
SSH connects to an already running daemon. Add `?password=...` to an SSH URI when that daemon requires a password (`&password=...` after `daemonPort`). Unreachable targets remain saved and retry automatically.
`ls` includes disabled and failed hosts. `inspect` includes safe connection details and recovery guidance.
JSON output never includes connection credentials.

`update --meta` replaces supplied keys; `--remove-meta` removes keys. Replacing a connection retains
the pinned daemon identity. Add `--replace-identity` with `--connection` only after verifying a changed
destination. `rm` removes the saved connection; agents and workspaces on that host keep running.

## Provider diagnostics

Ask the daemon to inspect the provider environment it actually uses:

```bash
ganger provider diagnostic claude
ganger provider diagnostic codex --json
ganger --host devbox:6767 provider diagnostic opencode
```

The diagnostic includes the configured command, daemon `PATH` and shell, matching binaries, resolved path, version, model count, and provider status. Use the global `--host` option for a remote daemon. This is the same diagnostic shown under **Settings → your host → Providers → provider → Diagnostic**.

## Running agents

Use `ganger run` to start a new agent with a task:

```bash
ganger run "implement user authentication"
ganger run --provider codex "refactor the API layer"
ganger run --no-wait "run the focused test suite"
ganger run --output-schema schema.json "name this branch"
ganger run --new-workspace worktree --worktree-mode branch-off --new-branch feature/x --base origin/main "implement feature X"
ganger run --workspace <workspace-id> "review the current diff"
ganger run --output-schema schema.json "extract release notes"
ganger run --output-schema '{"type":"object","properties":{"summary":{"type":"string"}},"required":["summary"]}' "summarize release notes"
```

From a human shell, a bare `ganger run` creates a new local workspace for the current directory. Use `--workspace <id>` to add the agent to an existing workspace, or `--new-workspace local|worktree` to explicitly create a separate workspace for the run.

Worktree creation accepts `--worktree-mode branch-off|checkout-branch|checkout-pr` plus the matching `--new-branch`/`--base`, `--branch`, or `--pr-number`/`--forge` options. Use `--worktree-slug` to choose the managed directory slug.

When an existing Ganger agent runs the same command, Ganger recognizes it through `GANGER_AGENT_ID`. Without explicit placement, the new agent becomes its subagent in the same workspace. `--workspace` can place that subagent elsewhere without changing its parent.

Use `--output-schema` to return only matching JSON output. You can pass a schema file path or an inline JSON schema object. This mode cannot be used with `--no-wait`.

By default, `ganger run` waits for completion. Use `--no-wait` to return immediately while the agent keeps running, the same flag `ganger send` takes.

The old `run --background` and `-d` aliases still mean `--no-wait`. They are deprecated, hidden
from help, and print a warning to stderr. Use `--no-wait` in scripts. Workspace visibility is
selected separately with `workspace create --background`; this release does not repurpose
`run --background`.

## Projects

Register the current directory as a project, then list the projects known to the daemon:

```bash
cd ~/dev/my-app
ganger project create
ganger project ls
```

Use the project ID from `ganger project ls` to rename, reset, or delete a project:

```bash
ganger project rename <project-id> "My app"
ganger project rename <project-id> --reset
ganger project delete <project-id>
```

`--reset` restores the name derived from the project directory. Deleting a project archives its active workspaces and removes the project from Ganger. It does not delete the project directory.

For a local daemon, `ganger project create [path]` defaults to the current directory and resolves relative paths on the CLI machine. When you use the global `--host` option or `GANGER_HOST`, provide a path that the target daemon can access:

```bash
ganger --host devbox:6767 project create /srv/repos/api
```

The remote daemon interprets that path on its own machine. See [Workspaces](workspaces.md) for how projects group working directories and sessions.

## Workspaces

Create a workspace independently when you want to prepare its files before starting an agent:

```bash
ganger workspace create --isolation local --path ~/dev/my-app --title main

ganger workspace create \
  --isolation worktree \
  --path ~/dev/my-app \
  --mode branch-off \
  --new-branch feature/auth \
  --worktree-slug feature-auth \
  --base origin/main

ganger workspace create \
  --isolation worktree \
  --path ~/dev/my-app \
  --mode checkout-branch \
  --branch feature/existing \
  --worktree-slug existing-copy

ganger workspace create \
  --isolation worktree \
  --path ~/dev/my-app \
  --mode checkout-pr \
  --pr-number 2186
```

Add `--background` to hide a workspace from default discovery. Its agents and terminals keep
ordinary history, persistence, hooks, and restart recovery. `--no-background` explicitly overrides
caller-workspace inheritance; omission inherits when run by a Ganger agent and defaults to false
from a human shell. Visibility is creation-only.

```bash
ganger workspace create --isolation local --background --path /path/to/repo
ganger run --workspace <workspace-id> --no-wait "review the checkout flow"
```

Exact workspace and agent IDs remain accessible regardless of listing visibility.

Then list, use, rename, or archive it:

```bash
ganger workspace ls
ganger workspace ls --background               # Also include background workspaces
ganger run --workspace <workspace-id> "implement authentication"
ganger workspace rename <workspace-id> "Auth rework"
ganger workspace rename <workspace-id> --reset   # back to the branch or directory name
ganger workspace archive <workspace-id>
```

Inside an agent session, `GANGER_WORKSPACE_ID` holds the agent's own workspace ID, so an agent can run `ganger workspace rename "$GANGER_WORKSPACE_ID" "Auth rework"` or `ganger workspace archive "$GANGER_WORKSPACE_ID"` even when other workspaces share its directory.

Add `--forge <name>` to PR checkout when Ganger cannot infer the forge from the source checkout. See [Git worktrees](worktrees/index.md) for setup hooks and services.

## Terminals

Use the workspace ID when multiple workspaces share a directory:

```bash
ganger terminal create --workspace <workspace-id> --name Development
ganger terminal ls --workspace <workspace-id> --json
ganger terminal send-keys <terminal-id> -l "echo ready"
ganger terminal send-keys <terminal-id> Enter
ganger terminal capture <terminal-id>
ganger terminal kill <terminal-id>
```

Creation defaults to the workspace directory. Add `--cwd <absolute-path>` to change the process directory while keeping that workspace as the owner. Unknown and archived workspace IDs fail.

Without `--workspace`, creation opens the project at `--cwd` or the current directory and reuses its oldest active workspace. Listing without `--workspace` filters by `--cwd` or the current directory and can include multiple workspaces. `ls --all` lists every terminal on the host and cannot be combined with directory or workspace filters.

Create and list results include `id`, `name`, `cwd`, and `workspaceId`. Use `--json` for structured output and the global `--host` option to target another daemon. These commands require a host that supports the [workspace terminal API](sdk/reference.md#clientterminals); older hosts return an update message.

## Workspace scripts

List, start, and stop the scripts configured in a workspace's `ganger.json`:

```bash
ganger script ls
ganger script start web
ganger script stop web
```

By default, Ganger selects the workspace whose directory is the current directory. Pass `--cwd <path>` to select a different directory, or `--workspace <workspace-id>` when a directory has multiple workspaces. Use the global `--host` option to target another daemon. These commands also accept standard output options such as `--json`.

The output includes each script's lifecycle and supervised terminal ID. Services also include their assigned port, proxy URL, and health. See [Git worktrees](worktrees/index.md#scripts-and-services) for `ganger.json` configuration.

## Plugins

> **Trust every plugin you add.** `ganger plugin add` and `ganger plugin install` mean “I trust this codebase.” Plugin server code and Git preparation commands run unsandboxed with the daemon user's access on the daemon host; client contributions run inside Ganger. Dependencies and future updates are part of that decision. With the global `--host` option, commands run on the remote daemon host.

Create and manage trusted plugins on a daemon:

```bash
ganger plugin init ./plugin
ganger plugin install ./plugin
ganger plugin add owner/slug
ganger plugin add git:owner/repository
ganger plugin add https://gitlab.com/group/repository.git --ref main
ganger plugin add git:owner/monorepo:plugins/review
ganger plugin ls [id]
ganger plugin update my-plugin
ganger plugin update --all
ganger plugin reload my-plugin
ganger plugin logs my-plugin
ganger plugin disable my-plugin
ganger plugin enable my-plugin
ganger plugin remove my-plugin
```

`ganger plugin reload <id>` reports the result of the reload itself: it waits while the daemon stops
and starts the plugin, however long that takes, and it queues behind the daemon's other plugin work.
Cancelling the command or losing the connection does not stop the daemon's work, and no listing or
log entry settles what a cancelled reload did — the [Plugin reference](plugins/reference.md)
covers those interim states. Running the reload again is what reports the result: it waits behind the
outstanding one, then stops and starts the plugin once more.

Bare `owner/slug` installs a reviewed listing from a registry you configure with `GANGER_PLUGIN_REGISTRY`; with none set, it is refused. Use `git:owner/repository` for GitHub
source, or `./plugin` for a local directory. Append `:<directory>` for a plugin in a monorepo.

`ganger plugin ls [id]` does not contact the remote. `ganger plugin logs <id>` returns the
plugin's recent daemon-side stdout and stderr. Add `--json` for structured entries, or run
`ganger --host <target> plugin logs <id>` for another daemon. See the
[Plugin reference](plugins/reference.md) for installation, trust, lifecycle, and log-retention
behavior.

## Listing agents

```bash
ganger ls                    # Non-archived agents in active workspaces
ganger ls -a                 # Also include archived and background agents, with a BACKGROUND column
ganger ls -g                 # Non-archived agents across all workspaces
ganger ls -a -g --json       # All agents, including archived, as JSON
ganger ls --background       # Also include background agents and agents in background workspaces
```

## Streaming output

Use `ganger attach` to stream an agent's output in real-time:

```bash
ganger attach abc123   # Attach to agent (Ctrl+C to detach)
```

Agent IDs can be shortened, `abc` works if it's unambiguous.

## Sending messages

Send follow-up tasks to a running or idle agent:

Use the recipient's agent ID from `ganger ls`, or [copy it from the agent's tab](orchestration-workflows.md#send-a-prompt-to-another-agent).

```bash
ganger send <id> "now run the tests"
ganger send <id> --image screenshot.png "what's wrong here?"
ganger send <id> --no-wait "run this task"
ganger send <id> --behavior interrupt "stop and do this instead"
```

Agent-originated sends (`GANGER_AGENT_ID` set) default to steering the running turn. Other sends default to interrupting it. Use `--behavior steer` or `--behavior interrupt` to override the default. Steering uses the same fallback as the client: if steering is unavailable, the running turn is interrupted and replaced.

## Viewing logs

```bash
ganger logs <id>                  # Full timeline
ganger logs <id> -f               # Follow (streaming)
ganger logs <id> --tail 10        # Last 10 entries
ganger logs <id> --filter tools   # Only tool calls
```

## Waiting for agents

Block until an agent finishes its current task:

```bash
ganger wait <id>
ganger wait <id> --timeout 60   # 60 second timeout
```

Useful in scripts or when one agent needs to wait for another.

## Schedules

Run an agent on a cron schedule. The CLI also accepts simple cadence presets and compiles them to cron. See [Schedules from the CLI](schedules-cli.md) for the full reference.

```bash
ganger schedule create --every 30m --cwd ~/dev/my-app "Continue the refactor and leave a note."
ganger schedule ls
ganger schedule pause <id>
```

## Permissions

Agents may request permission for certain actions. Manage these from the CLI:

```bash
ganger permit ls                # List pending requests
ganger permit allow <id>        # Allow all pending for agent
ganger permit deny <id> --all   # Deny all pending
```

## Agent modes

Change an agent's operational mode (provider-specific):

```bash
ganger agent mode <id> --list   # Show available modes
ganger agent mode <id> bypass   # Set bypass mode
ganger agent mode <id> plan     # Set plan mode
ganger agent detach <id>        # Make a subagent top-level
```

Detaching is an explicit lifecycle action, not a creation flag. The agent keeps running; only its relationship to its parent changes.

## Daemon management

Define an instance once, then start its saved configuration:

```bash
ganger daemon config set daemon.listen 127.0.0.1:6799 --home ~/ganger-test
ganger daemon start --home ~/ganger-test
ganger project ls --home ~/ganger-test
ganger daemon restart --home ~/ganger-test
ganger daemon stop --home ~/ganger-test
```

`start` runs in the background and reports the actual listening address and supervisor PID. It accepts only home selection and `--timeout <seconds>` (default 600). If waiting times out, the supervisor remains running: use the printed status, log, and stop instructions. A worker that exits before becoming ready makes startup fail.

`restart` requests a replacement worker from the existing supervisor. It rereads the file and retains the supervisor's original environment and arguments. Success confirms a different ready worker, following a changed address for a home target. It never starts a stopped daemon or refreshes the supervisor binary. A timeout reports whether the request was acknowledged; it does not prove why reconnection failed.

`stop --home` waits for that local supervisor to exit. On POSIX it signals the supervisor without contacting a TCP endpoint. On Windows it uses the ready daemon's shutdown RPC; an unbound instance requires explicit `--force`. `--force` permits forced process-tree cleanup after the graceful timeout (default 15 seconds). `stop --host` only reports **shutdown requested**; remote process exit is not verified. A service manager may start another instance after the captured supervisor exits.

`status` separates local supervisor state, its published endpoint, the configured address, and RPC reachability. A stopped home is never probed at its configured address. An unbound live supervisor is **not ready**. If an authenticated local connection remains open but status details time out, the result stays `reachable` with a note explaining the unavailable details. Worker and provider fields are omitted. An explicit `--host` query still fails when its status request fails.

`reload` validates the file, applies runtime-safe changes, and reports `appliedPaths`, `restartRequiredPaths`, and `overrideControlledPaths`. It never implicitly restarts. Use `--json` or `--format yaml` for structured results. An older host lacking the capability reports that it needs an update.

The root aliases `start`, `status`, `restart`, `reload`, and `pair` use the same commands as `daemon`. Root `run` and `stop` remain agent operations.

### Foreground deployments and migration

Use environment overrides with the foreground deployment command:

```bash
GANGER_LISTEN=127.0.0.1:6799 ganger daemon run --home ~/ganger-test
```

It stays attached until the supervisor exits or you cancel, without a readiness timeout. Worker restart retains these launch inputs. Stop and relaunch the deployment to change them. If the home already has a live supervisor, `run` returns `already_running` without owning or launching a foreground process.

Managed `start` ignores inherited daemon-setting overrides, including `PORT`, `GANGER_LISTEN`, voice, and web UI settings. It preserves provider credentials and executable/runtime controls. `start --foreground` is removed; use `daemon run`. Former start/restart configuration flags such as `--port` and `--web-ui` fail before side effects, with the corresponding `config set` migration. See [configuration edits](configuration.md#apply-changes).

### Select one daemon

Every daemon-connected CLI command accepts global `--home` or `--host`, before or after the command. A home selects a local supervisor's published endpoint; a host selects an explicit endpoint. There is no configured-address or default-port fallback.

| Selectors                                  | Result                                                 |
| ------------------------------------------ | ------------------------------------------------------ |
| `--home`                                   | That local home, overriding both environment selectors |
| `--host`                                   | That endpoint, overriding both environment selectors   |
| Both flags, or conflicting duplicate flags | `TARGET_AMBIGUOUS`                                     |
| Only `GANGER_HOME` or only `GANGER_HOST`     | The corresponding target                               |
| Both environment selectors, without a flag | `TARGET_AMBIGUOUS`                                     |
| Neither                                    | Default local home, `~/.ganger`                         |

Local-only `start`, `daemon run`, `config`, `onboard`, and `set-password` reject explicit `--host` and ignore `GANGER_HOST`. Endpoint operations retain TCP, Unix socket, Windows pipe, SSH, and pairing-offer transports. A host-side CLI controlling a container needs `--host` or `GANGER_HOST`.

## Connecting to a remote daemon

The global `--host` option accepts either a local target (`host:port`, a unix socket, or a Windows pipe), an SSH URI, or a pairing link, the same `http://<this PC>:<port>/#offer=...` link the mobile app uses for QR pairing. With a pairing link the CLI connects straight to that daemon over the encrypted channel, pinned to the daemon key in the link. A daemon answers another machine only over that channel.

Get a pairing link from the daemon you want to control:

```bash
ganger daemon pair                 # prints the QR and link
ganger daemon pair --home-network  # listen on the home network first (restart to apply)
ganger daemon pair --json          # structured output; never prompts
```

While the daemon listens on this PC only, there is nothing to pair with and `pair` returns a `THIS_PC_ONLY` error. Run `ganger daemon pair --home-network`, or set `daemon.listen` to your VPN address, then restart the daemon. For a stopped home, pairing is labelled offline and the output includes a start instruction. See [Connectivity](connectivity.md) and [Security](security.md).

Use it from another machine on the same network or VPN:

```bash
ganger --host 'http://192.168.1.10:6767/#offer=eyJ2IjozLC...' ls
ganger --host "$OFFER_URL" run "fix the failing tests"
```

You can also set it once via `GANGER_HOST` instead of passing `--host` on every command. An explicit flag overrides the environment variable.

## Multi-agent workflows

The CLI is designed to be used by agents themselves. You can instruct an agent to spawn sub-agents for parallel work:

```bash
# Agent A spawns Agent B and waits for it
agent_id=$(ganger run --no-wait --quiet --title api-agent "implement the API")
ganger wait "$agent_id"
ganger logs "$agent_id" --tail 5
```

Because Agent A's ID is present in the environment, Agent B is created as its subagent in the same workspace unless `--workspace` is specified.

Simple implement + verify loop:

```bash
# Requires jq
while true; do
  ganger run --provider codex "make the tests pass" >/dev/null

  verdict=$(ganger run --provider claude --output-schema '{"type":"object","properties":{"criteria_met":{"type":"boolean"}},"required":["criteria_met"],"additionalProperties":false}' "ensure tests all pass")
  if echo "$verdict" | jq -e '.criteria_met == true' >/dev/null; then
    echo "criteria met"
    break
  fi
done
```

This pattern enables hierarchical task decomposition, a lead agent can break down work, delegate to specialists, and synthesize results.

## Output formats

Most commands support multiple output formats for scripting:

```bash
ganger ls --json                # JSON output
ganger ls --format yaml         # YAML output
ganger ls -q                    # IDs only (quiet)
```

## Global options

- `--host <target>`, connect to a different daemon (`host:port`, unix socket, SSH URI, or a `http://<this PC>:<port>/#offer=...` pairing link). See [Connecting to a remote daemon](#connecting-to-a-remote-daemon).
- `--json`, JSON output
- `-q, --quiet`, minimal output
- `--no-color`, disable colors
