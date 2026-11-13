---
title: Configuration
description: Configure managed instances and foreground deployments.
nav: Configuration
order: 40
category: Configuration
---

# Configuration

Managed instances load their configuration from the home’s `config.json` and defaults. Foreground deployments can override that file with environment variables.

## Where config lives

By default, Ganger uses `~/.ganger` as its home directory. The configuration file is:

```bash
~/.ganger/config.json
```

You can change the home directory by setting `GANGER_HOME` or selecting `--home` on a CLI command.

## Precedence

Managed `start` and Desktop use defaults, then `config.json`. Inherited daemon-setting environment variables are removed from their launches.

Foreground `ganger daemon run`, Docker, and direct supervisor launches apply environment variables after the file. Existing legacy supervisor flags retain their precedence across worker restart. Changing deployment overrides requires stopping and relaunching that deployment. Lists append across sources, including hostnames and CORS origins.

## Example

Minimal example that configures listening address, hostnames, and MCP:

```json
{
  "version": 1,
  "daemon": {
    "listen": "127.0.0.1:6767",
    "hostnames": ["localhost", ".localhost"],
    "mcp": { "enabled": true }
  }
}
```

`daemon.hostnames` is the primary field. The old `daemon.allowedHosts` name still works as a deprecated alias for backward compatibility.

## Apply changes

Edit the selected file through the CLI:

```bash
ganger daemon config get daemon.listen --home ~/ganger-test
ganger daemon config set daemon.listen 127.0.0.1:6800 --home ~/ganger-test
ganger daemon config unset features.webUi.enabled --home ~/ganger-test
```

`get [path]` reports configured values and labels missing fields unset. It does not create a home. `set` parses JSON, otherwise treats the input as a string; `--string` forces a literal string. `--json` selects output format. Use whole-object JSON for dynamic keys containing dots. Unknown paths, invalid values, and invalid existing files are rejected without writing. Passwords use `set-password`.

A successful edit saves the validated file, then reloads once if the instance is reachable. Output distinguishes applied changes, restart requirements, and deployment overrides. A stopped/unbound/unreachable instance reports **saved; not applied**. A failed reload reports **saved; reload failed** with a nonzero exit; the file remains saved. Edits never implicitly restart.

After editing `config.json` directly, reload it:

```bash
ganger reload
```

The daemon validates the complete file before applying anything. It applies runtime-safe changes and lists any settings that still need a restart. If it reports restart-required paths, run:

```bash
ganger daemon restart
```

Runtime-safe settings include MCP settings, browser tools, hostnames, CORS origins, trusted proxies, Git process limits, agent and terminal profiles, provider definitions, metadata generation, provider catalog timeout, and the global plugin switch. Removing one of these settings applies its omitted-field behavior; removing a provider removes it from future launches.

Idle runtime cleanup, listen addresses, authentication, worktree allocation, service-proxy addresses, the bundled web UI, logging, speech, voice, credentials, and local model settings require a restart. Reload applies other valid edits in the same file before reporting those paths.

Deployment environment variables and legacy supervisor flags remain authoritative. Reload reports a changed file setting under `overrideControlledPaths` when a launch override prevents it from taking effect. This includes startup settings such as listen addresses, passwords, service-proxy and web UI settings, logging, speech, and voice configuration. List settings such as hostnames and CORS origins still append across sources, so values from `config.json` continue to apply. Stop and relaunch the deployment without the override to make the file value authoritative.

## Agent providers

Agent providers, both the first-class ones Ganger ships with and custom entries you add under `agents.providers`, are documented on their own page.

See [Providers](providers.md) for the mental model and [Supported providers](supported-providers.md) for the full list of agents Ganger can launch. For pointing Claude at Anthropic-compatible endpoints (Z.AI, Alibaba/Qwen), multiple profiles, custom binaries, ACP agents, and the `additionalModels` merge behavior, see [Custom providers](custom-providers.md). The full field reference is `docs/custom-providers.md` in the Ganger repository.

## Idle runtimes

Ganger releases resumable idle agent processes after one hour when its daemon baseline allows
cleanup and any implemented provider check agrees. Your next prompt resumes the same conversation. Disable this
for the entire host by turning off **Release idle agents** in **Settings → your host → Agents**, or with:

```json
{ "agents": { "idleRuntimeCleanup": false } }
```

This setting defaults to `true`. Changes in Settings apply immediately; config-file edits apply
on config reload. Re-enabling keeps existing idle timestamps. There is no per-agent setting. Providers without a runtime safety check use the same daemon baseline and one-hour idle
period. Active work, descendants and pending finish notifications prevent cleanup. ACP adapters
also retain runtimes with running ACP terminals, including silent ones; exited terminals do not
prevent cleanup. This check does not inspect processes launched internally by the provider.

## Worktrees

New worktrees are created under `$GANGER_HOME/worktrees` by default. To place new worktrees somewhere else, set `worktrees.root`:

```json
{
  "worktrees": {
    "root": "/mnt/fast/ganger-worktrees"
  }
}
```

Relative paths are resolved against `GANGER_HOME`. Existing worktrees remain where they are; changing this setting only changes where Ganger creates and discovers Ganger-managed worktrees going forward.

## Voice

Voice is configured through `features.dictation` and `features.voiceMode`. Provider credentials and options live inline at `features.dictation.stt`, `features.voiceMode.stt`, and `features.voiceMode.tts`.

For voice philosophy, architecture, and complete local/OpenAI setup examples, see [Voice docs](voice.md).

## Bundled web UI

The daemon can serve the browser web client from the same HTTP server. This is enabled in the official Docker image and disabled by default for normal CLI and desktop-managed daemons.

Enable it from the CLI:

```bash
ganger daemon config set features.webUi.enabled true
ganger daemon start
```

Or set the environment variable:

```bash
GANGER_WEB_UI_ENABLED=true ganger daemon run
```

Or persist it in `config.json`:

```json
{
  "features": {
    "webUi": {
      "enabled": true
    }
  }
}
```

When enabled, open the daemon HTTP origin on this PC, for example `http://localhost:6767/`, to load the web app. The daemon serves it to this PC only; API and WebSocket requests still require the configured password.

## Logging

Daemon logging uses separate console and file sinks by default:

- Console: `info` and above
- File (`$GANGER_HOME/daemon.log`): `trace` and above
- File rotation: `10m` max file size, `3` rotated files kept alongside the active file

```json
{
  "log": {
    "console": {
      "level": "info",
      "format": "pretty"
    },
    "file": {
      "level": "trace",
      "path": "daemon.log",
      "rotate": {
        "maxSize": "10m",
        "maxFiles": 3
      }
    }
  }
}
```

Legacy fields `log.level` and `log.format` are still supported and map to the new destination settings.

## Password authentication

You can require a password to connect to the daemon. When set, all HTTP and WebSocket clients must authenticate. Only the `/api/health` liveness endpoint is exempt, so that process supervisors and load balancers can probe without credentials.

The easiest way to set a password is with the CLI:

```bash
ganger daemon set-password
```

This prompts for a password, writes the bcrypt hash to `config.json`, and tells you to restart the daemon. Authentication is a startup setting, so `ganger reload` will also report it as restart-required.

Alternatively, set the `GANGER_PASSWORD` environment variable (plaintext, hashed automatically at startup):

```bash
GANGER_PASSWORD=my-secret ganger daemon start
```

Or write the hash directly in `config.json`:

```json
{
  "daemon": {
    "auth": {
      "password": "$2b$12$..."
    }
  }
}
```

After setting a password, restart the daemon for the change to take effect.

### Connecting with a password

The CLI picks up a password from, in order:

1. The `password` query parameter on a `tcp://` host URI:

   ```bash
   ganger --host "tcp://192.168.1.10:6767?password=my-secret" ls
   ```

2. The `GANGER_PASSWORD` environment variable, used as a fallback when the host carries no embedded password (works for `localhost:6767`, bare `host:port`, or `tcp://` hosts without a `password=` query):

   ```bash
   GANGER_PASSWORD=my-secret ganger ls
   GANGER_PASSWORD=my-secret ganger --host 192.168.1.10:6767 ls
   ```

A `password=` in the URI always wins over the env var, so you can keep `GANGER_PASSWORD` set globally and still target a different daemon by spelling its password into the URI.

In the mobile app, enter the password in the direct connection setup screen.

## Phones and other PCs

The daemon listens on this PC only by default. To let devices on your home network pair with it, run `ganger daemon pair --home-network`, which sets `daemon.listen` to `0.0.0.0:<port>`, then restart the daemon. Over your own VPN, set `daemon.listen` to the VPN address instead. See [Connectivity](connectivity.md) for the steps and [Security](security.md) for the encryption model.

## Common env vars

- `GANGER_HOME`, set Ganger home directory
- `GANGER_HOST`, set the daemon target for CLI commands
- `GANGER_PASSWORD`, on the daemon, the password to require (plaintext, hashed at startup); on the CLI, the password used to connect when the host URI doesn't include one
- `GANGER_LISTEN`, override `daemon.listen`
- `GANGER_HOSTNAMES`, override/extend `daemon.hostnames`
- `GANGER_ALLOWED_HOSTS`, deprecated alias for `GANGER_HOSTNAMES`
- `GANGER_WEB_UI_ENABLED`, enable or disable the daemon-served web UI
- `GANGER_WEB_UI_DIST_DIR`, override the daemon web UI build directory
- `GANGER_TRUSTED_PROXIES`, configure trusted reverse proxy ranges for `X-Forwarded-*` headers
- `GANGER_LOG_CONSOLE_LEVEL`, override `log.console.level`
- `GANGER_LOG_FILE_LEVEL`, override `log.file.level`
- `GANGER_LOG_FILE_PATH`, override `log.file.path`
- `GANGER_LOG_FILE_ROTATE_SIZE`, override `log.file.rotate.maxSize`
- `GANGER_LOG_FILE_ROTATE_COUNT`, override `log.file.rotate.maxFiles`
- `GANGER_LOG`, `GANGER_LOG_FORMAT`, legacy log overrides (still supported)
- `OPENAI_API_KEY`, `OPENAI_BASE_URL`, fallback speech credentials and base URL when neither a site value nor an endpoint env value is set
- `OPENAI_STT_API_KEY`, `OPENAI_STT_BASE_URL`, speech-to-text key and base URL fallbacks when no value is saved at the dictation or voice-mode STT site
- `OPENAI_TTS_API_KEY`, `OPENAI_TTS_BASE_URL`, text-to-speech key and base URL fallbacks when no value is saved at the voice-mode TTS site
- `GANGER_VOICE_LLM_PROVIDER`, override voice LLM provider (`claude`, `codex`, `opencode`)
- `GANGER_DICTATION_STT_PROVIDER`, `GANGER_VOICE_STT_PROVIDER`, `GANGER_VOICE_TTS_PROVIDER`, override voice provider selection (`local` or `openai`)
- `GANGER_LOCAL_MODELS_DIR`, control local model directory
- `GANGER_DICTATION_LOCAL_STT_MODEL`, override local dictation STT model
- `GANGER_VOICE_LOCAL_STT_MODEL`, `GANGER_VOICE_LOCAL_TTS_MODEL`, override local voice STT/TTS models
- `GANGER_DICTATION_LANGUAGE`, `GANGER_VOICE_LANGUAGE`, override dictation and voice STT language
- `GANGER_VOICE_LOCAL_TTS_SPEAKER_ID`, `GANGER_VOICE_LOCAL_TTS_SPEED`, optional local voice TTS tuning
