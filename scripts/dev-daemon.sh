#!/usr/bin/env bash
set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export PATH="$SCRIPT_DIR/../node_modules/.bin:$PATH"

source "$SCRIPT_DIR/dev-home.sh"

export GANGER_LISTEN="${GANGER_LISTEN:-127.0.0.1:6768}"
configure_dev_ganger_home

if [ -z "${GANGER_LOCAL_MODELS_DIR}" ]; then
  export GANGER_LOCAL_MODELS_DIR="$HOME/.ganger/models/local-speech"
  mkdir -p "$GANGER_LOCAL_MODELS_DIR"
fi

echo "══════════════════════════════════════════════════════"
echo "  Ganger Dev Daemon"
echo "══════════════════════════════════════════════════════"
echo "  Home:    ${GANGER_HOME}"
echo "  Models:  ${GANGER_LOCAL_MODELS_DIR}"
echo "  Listen:  ${GANGER_LISTEN}"
echo "══════════════════════════════════════════════════════"

export GANGER_CORS_ORIGINS="${GANGER_CORS_ORIGINS:-*}"
export GANGER_NODE_INSPECT="${GANGER_NODE_INSPECT:---inspect=0}"

if [ "${GANGER_SKIP_DEV_SERVER_BUILD:-0}" = "1" ]; then
  exec npm run dev:server:watch
fi

exec sh -c 'npm run build:server-deps && npm run dev:server:watch'
