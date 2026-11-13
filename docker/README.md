# Ganger Docker Image

This directory contains the Ganger daemon image. No image is published; build it
from the repository root first:

```bash
docker build -f docker/base/Dockerfile -t ganger:local .
```

The image runs the daemon headless and serves the bundled web UI from the same
HTTP origin. Start it, then open the daemon URL in a browser.

```bash
docker run -d --name ganger \
  -p 6767:6767 \
  -e GANGER_PASSWORD=change-me \
  -v "$PWD/ganger-home:/home/ganger" \
  -v "$PWD:/workspace" \
  ganger:local
```

Then open `http://localhost:6767`. The daemon answers plain HTTP and WebSocket
requests only from loopback inside the container, so read the security notes in
the guide below before relying on a published port.

The base image intentionally does not bundle agent CLIs. Extend it with the
agents you use:

```Dockerfile
FROM ganger:local

USER root
RUN npm install -g @openai/codex @anthropic-ai/claude-code
```

See [docs/docker.md](../docs/docker.md) for Compose, reverse proxy, security,
agent auth, and troubleshooting notes.
