---
title: Docker
description: Run the Ganger daemon and bundled web UI in a Docker image you build yourself.
nav: Docker
order: 6
category: Getting started
---

# Docker

The Ganger Docker image runs the daemon and serves the bundled browser UI from the same HTTP origin. It is meant for servers, dev boxes, NAS devices, homelab hosts, and other places where you want Ganger running without the desktop app.

No image is published. Build it from `docker/` in the Ganger repository:

```bash
docker build -f docker/base/Dockerfile -t ganger:local .
docker run -d --name ganger \
  -p 6767:6767 \
  -e GANGER_PASSWORD=change-me \
  -v "$PWD/ganger-home:/home/ganger" \
  -v "$PWD:/workspace" \
  ganger:local
```

The daemon answers plain HTTP and WebSocket requests, including the web UI, only from loopback inside the container. Requests through the published port arrive from Docker's network, so they get a 403 unless they open the encrypted channel that paired devices use. See [Security](security.md).

If you set `GANGER_PASSWORD`, use that same password when you connect from the mobile app or CLI.

## What the image includes

The image:

- installs the Ganger daemon and CLI
- serves the bundled web UI
- listens on `0.0.0.0:6767` inside the container
- stores daemon state under `/home/ganger/.ganger`
- runs the daemon and launched agents as the non-root `ganger` user

The image does not bundle agent CLIs such as Claude Code, Codex, OpenCode, Copilot, Pi, or Muse Code. Add the agents you use with a small child image.

Host-side CLI commands select the container explicitly, for example `ganger project ls --host 127.0.0.1:6767`. Without an endpoint selector the CLI looks for a local home’s supervisor. Container environment settings are deployment overrides; worker restart preserves them. Your container manager owns full supervisor replacement.

## Docker Compose

```yaml
services:
  ganger:
    image: ganger:local
    container_name: ganger
    restart: unless-stopped
    ports:
      - "6767:6767"
    environment:
      GANGER_PASSWORD: "change-me"
      # GANGER_HOSTNAMES: "ganger.example.com,.lan"
    volumes:
      - ./ganger-home:/home/ganger
      - ./workspace:/workspace
```

Start it:

```bash
docker compose up -d
```

## Install agent CLIs

Create a child image for the providers you want available:

```Dockerfile
FROM ganger:local

USER root
RUN npm install -g @openai/codex @anthropic-ai/claude-code opencode-ai
```

Build it:

```bash
docker build -t ganger-with-agents .
```

Then use `image: ganger-with-agents` in Compose.

Leave the child image user as root. The base entrypoint uses root only for first-run mounted-volume setup, then drops the daemon and launched agents to the non-root `ganger` user.

You can authenticate agents either by passing provider environment variables or by running the provider login flow inside the container:

```bash
docker exec -it --user ganger ganger codex
docker exec -it --user ganger ganger claude
```

Agent credentials persist in `/home/ganger`.

## Volumes

Mount two paths for most deployments:

| Mount         | Purpose                                                                   |
| ------------- | ------------------------------------------------------------------------- |
| `/home/ganger` | Ganger state plus agent config and credentials such as `.codex`, `.claude` |
| `/workspace`  | Code that Ganger and launched agents can read and write                    |

On Linux, the built-in `ganger` user is uid/gid `1000:1000`. Make mounted directories writable by that user, or run the container with Docker's `--user` / Compose `user:` option.

## Reverse proxy

Forward normal HTTP traffic and WebSocket upgrades to the container.

Caddy:

```caddy
ganger.example.com {
  reverse_proxy 127.0.0.1:6767
}
```

Nginx:

```nginx
server {
    listen 443 ssl;
    server_name ganger.example.com;

    location / {
        proxy_pass http://127.0.0.1:6767;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

If you reach Ganger by DNS name, allow that host:

```yaml
environment:
  GANGER_HOSTNAMES: "ganger.example.com,.lan"
```

IPs and `localhost` are allowed by default.

## Security

Set `GANGER_PASSWORD` for any published port or network-reachable deployment. Only the encrypted channel answers requests from outside the container; plain HTTP, the web UI and plain WebSocket sessions answer loopback only. The daemon API and WebSocket are protected by password auth when configured.

Agents can access whatever you mount into `/workspace` and whatever credentials you place in `/home/ganger`. Keep those mounts scoped to what the agents should be able to use.

See [Security](security.md) for the full daemon trust model.

## Troubleshooting

- **The UI loads but cannot connect:** if `GANGER_PASSWORD` is set, add a direct connection with the same password.
- **403 Host not allowed:** set `GANGER_HOSTNAMES` to the DNS names you use.
- **Provider not available:** install that agent CLI in a child image or make sure the binary is on `PATH`.
- **Permission errors in `/workspace`:** make the mounted directory writable by uid/gid `1000:1000`, or run the container as the host uid/gid.
- **Logs:** run `docker logs ganger`, or inspect `/home/ganger/.ganger/daemon.log` inside the container.
