# Running Ganger in Docker

The image in [`docker/`](../docker/) runs the daemon on a server, VM, NAS, or
homelab box. No image is published; build it yourself (see
[Building Locally](#building-locally)). The image also serves the bundled browser web UI, so one
container gives you both the daemon API and a self-hosted UI.

## How it works

The image:

- builds `@ganger/server` and `@ganger/cli` from source-built workspace tarballs
- runs the daemon as the non-root `ganger` user
- listens on `0.0.0.0:6767` inside the container
- enables the bundled daemon web UI with `GANGER_WEB_UI_ENABLED=true`
- stores daemon state and agent credentials under `/home/ganger`
- leaves agent CLIs out of the base image

Open the container's HTTP origin, for example `http://localhost:6767`, to load
the web UI. The served app receives a same-origin connection hint and connects
back to that daemon. Static UI files load without daemon auth; API and
WebSocket requests still require `GANGER_PASSWORD` when one is configured.

Host-side CLI commands select the container explicitly, for example `ganger project ls --host 127.0.0.1:6767`. Without an endpoint selector the CLI looks for a local home’s supervisor. Container environment settings are deployment overrides; worker restart preserves them. Your container manager owns full supervisor replacement.

## Quick Start

```bash
docker run -d --name ganger \
  -p 6767:6767 \
  -e GANGER_PASSWORD=change-me \
  -v "$PWD/ganger-home:/home/ganger" \
  -v "$PWD:/workspace" \
  ganger:local
```

Then open:

```text
http://localhost:6767
```

If you set `GANGER_PASSWORD`, enter the same password when adding the direct
daemon connection in the web UI or another Ganger client.

## Docker Compose

Use [`docker/docker-compose.example.yml`](../docker/docker-compose.example.yml):

```bash
cp docker/docker-compose.example.yml docker-compose.yml
$EDITOR docker-compose.yml
docker compose up -d
```

Minimal example:

```yaml
services:
  ganger:
    image: ganger:local
    restart: unless-stopped
    ports:
      - "6767:6767"
    environment:
      GANGER_PASSWORD: "change-me"
    volumes:
      - ./ganger-home:/home/ganger
      - ./workspace:/workspace
```

## Installing Agents

The base image does not preinstall Claude Code, Codex, OpenCode, Copilot, Pi, or
other agent CLIs. That keeps the default image small and avoids coupling Ganger
releases to third-party agent release cycles.

Create a child image for the agents you use:

```Dockerfile
FROM ganger:local

USER root
RUN npm install -g @openai/codex @anthropic-ai/claude-code opencode-ai
```

Build it:

```bash
docker build -f Dockerfile -t ganger-with-agents .
```

Then use `image: ganger-with-agents` in Compose.

Leave the child image user as root. The base entrypoint uses root only for
first-run directory setup, then drops the daemon and launched agents to the
non-root `ganger` user.

An example child image is in
[`docker/Dockerfile.agents.example`](../docker/Dockerfile.agents.example).

You can also mount credentials from the host or run agent login once inside the
container:

```bash
docker exec -it --user ganger ganger codex
docker exec -it --user ganger ganger claude
```

Agent credentials and config persist in `/home/ganger`, alongside daemon state.
Provider environment variables such as `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`,
`OPENAI_BASE_URL`, or `ANTHROPIC_BASE_URL` can be passed through `docker run -e`
or `compose.environment`; Ganger passes them to launched agents.

## Volumes

| Mount         | Purpose                                                                  |
| ------------- | ------------------------------------------------------------------------ |
| `/home/ganger` | Ganger state under `.ganger` plus agent config such as `.codex`, `.claude` |
| `/workspace`  | Code that Ganger and launched agents can read and write                   |

The image defaults:

| Variable       | Default              |
| -------------- | -------------------- |
| `HOME`         | `/home/ganger`        |
| `GANGER_HOME`   | `/home/ganger/.ganger` |
| `GANGER_LISTEN` | `0.0.0.0:6767`       |

If you bind-mount host directories on Linux, make sure the container user can
write them. The built-in `ganger` user has uid/gid `1000:1000`. For a different
host uid/gid, either adjust ownership on the mounted directories or run the
container with Docker's `--user` / Compose `user:` option.

## Reverse Proxies

When serving Ganger behind a reverse proxy, forward normal HTTP requests and
WebSocket upgrades to the same daemon port.

Caddy example:

```caddy
ganger.example.com {
  reverse_proxy 127.0.0.1:6767
}
```

Nginx example:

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

If you reach the daemon by DNS name, set `GANGER_HOSTNAMES` so host-header
validation allows that name:

```yaml
environment:
  GANGER_HOSTNAMES: "ganger.example.com,.lan"
```

IPs and `localhost` are allowed by default.

## Security

- Set `GANGER_PASSWORD` for any published port or network-reachable deployment.
- Prefer HTTPS at the reverse proxy for direct browser access.
- Plain HTTP and WebSocket requests, including the web UI and its API, are
  answered only when they come from a loopback address inside the container.
  Requests through a published port arrive from Docker's network, not loopback,
  and get a 403. Phones and other PCs pair with the daemon and connect over the
  encrypted channel (`/ws?channel=secure`).
- The container is the isolation boundary for agents. Agents can read and write
  whatever you mount into `/workspace` and whatever credentials you place in
  `/home/ganger`.
- The daemon API and WebSocket remain protected by password auth when
  configured.

## Building Locally

```bash
docker build -f docker/base/Dockerfile -t ganger:local .
```

To assert the source tree version while building:

```bash
docker build \
  --build-arg GANGER_VERSION=0.1.102 \
  -t ganger:0.1.102 \
  -f docker/base/Dockerfile \
  .
```

The image builds for `linux/amd64` and `linux/arm64`.

## Troubleshooting

- **The web UI loads but cannot connect**: if `GANGER_PASSWORD` is set, add a
  direct connection with the same password.
- **403 Host not allowed**: set `GANGER_HOSTNAMES` to the DNS names you use.
- **Provider not available**: install that agent CLI in a child image or mount a
  runtime where the binary is on `PATH`.
- **Permission errors in `/workspace`**: make the mounted directory writable by
  uid/gid `1000:1000`, or run the container as the host uid/gid.
- **Logs**: inspect `docker logs ganger` or
  `/home/ganger/.ganger/daemon.log` inside the container.
