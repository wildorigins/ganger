# syntax=docker/dockerfile:1

ARG NODE_IMAGE=node:22-bookworm-slim
FROM --platform=$BUILDPLATFORM ${NODE_IMAGE} AS source-pack

ARG GANGER_VERSION

ENV ONNXRUNTIME_NODE_INSTALL=skip

WORKDIR /tmp/ganger-src
COPY . .

RUN set -eux; \
    if [ -n "${GANGER_VERSION:-}" ]; then \
      test "$(node -p "require('./package.json').version")" = "${GANGER_VERSION}"; \
    fi; \
    node -e 'const fs=require("node:fs"); const pkg=JSON.parse(fs.readFileSync("package.json","utf8")); delete pkg.scripts.prepare; fs.writeFileSync("package.json", `${JSON.stringify(pkg)}\n`);'; \
    npm ci

RUN set -eux; \
    mkdir -p /tmp/ganger-packs; \
    npm pack --workspace=@ganger/highlight --pack-destination /tmp/ganger-packs; \
    npm pack --workspace=@ganger/secure-channel --pack-destination /tmp/ganger-packs; \
    npm pack --workspace=@ganger/protocol --pack-destination /tmp/ganger-packs; \
    npm pack --workspace=@ganger/client --pack-destination /tmp/ganger-packs; \
    npm pack --workspace=@ganger/plugin --pack-destination /tmp/ganger-packs; \
    npm pack --workspace=@ganger/server --pack-destination /tmp/ganger-packs; \
    npm pack --workspace=@ganger/cli --pack-destination /tmp/ganger-packs

FROM ${NODE_IMAGE}

ENV HOME=/home/ganger \
    GANGER_HOME=/home/ganger/.ganger \
    GANGER_LISTEN=0.0.0.0:6767 \
    GANGER_WEB_UI_ENABLED=true \
    GANGER_LOG_FORMAT=json \
    GANGER_LOG_LEVEL=info \
    CLAUDE_CONFIG_DIR=/home/ganger/.claude \
    CODEX_HOME=/home/ganger/.codex \
    XDG_CONFIG_HOME=/home/ganger/.config \
    XDG_DATA_HOME=/home/ganger/.local/share \
    XDG_STATE_HOME=/home/ganger/.local/state \
    XDG_CACHE_HOME=/home/ganger/.cache \
    ONNXRUNTIME_NODE_INSTALL=skip

RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends \
      bash \
      ca-certificates \
      curl \
      git \
      gosu \
      lbzip2 \
      openssh-client \
      procps \
      tini; \
    rm -rf /var/lib/apt/lists/*

COPY --from=source-pack /tmp/ganger-packs /tmp/ganger-packs
RUN set -eux; \
	npm install -g /tmp/ganger-packs/*.tgz; \
    rm -rf /tmp/ganger-packs; \
    npm cache clean --force; \
    server_entry="$(npm root -g)/@ganger/server/dist/scripts/supervisor-entrypoint.js"; \
    test -f "$server_entry"; \
    printf '%s\n' "$server_entry" > /etc/ganger-server-entry; \
    node --check "$server_entry"

RUN set -eux; \
    existing_group="$(getent group 1000 | cut -d: -f1 || true)"; \
    if [ -n "$existing_group" ] && [ "$existing_group" != "ganger" ]; then \
      groupmod --new-name ganger "$existing_group"; \
    elif [ -z "$existing_group" ]; then \
      groupadd --gid 1000 ganger; \
    fi; \
    existing_user="$(getent passwd 1000 | cut -d: -f1 || true)"; \
    if [ -n "$existing_user" ] && [ "$existing_user" != "ganger" ]; then \
      usermod --login ganger --gid ganger --home /home/ganger --shell /bin/bash "$existing_user"; \
    elif [ -z "$existing_user" ]; then \
      useradd --uid 1000 --gid ganger --create-home --home-dir /home/ganger --shell /bin/bash ganger; \
    fi; \
    mkdir -p \
      /workspace \
      "$GANGER_HOME" \
      "$CLAUDE_CONFIG_DIR" \
      "$CODEX_HOME" \
      "$XDG_CONFIG_HOME" \
      "$XDG_DATA_HOME" \
      "$XDG_STATE_HOME" \
      "$XDG_CACHE_HOME"; \
    chown -R ganger:ganger /home/ganger /workspace

COPY docker/base/rootfs/ /
RUN chmod +x /usr/local/bin/ganger-docker-entrypoint

WORKDIR /workspace

EXPOSE 6767
VOLUME ["/home/ganger"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "const listen=process.env.GANGER_LISTEN||'0.0.0.0:6767'; const m=listen.match(/:(\\d+)$/); const port=m?Number(m[1]):6767; require('http').get({hostname:'127.0.0.1',port,path:'/api/health'},r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"

ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/ganger-docker-entrypoint"]
