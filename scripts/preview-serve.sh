#!/usr/bin/env bash
# Local preview of the built admin web on a disposable Pi agent store.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(mktemp -d "${TMPDIR:-/tmp}/thebe-preview-XXXXXX")"
mkdir -p "$tmp/workspace" "$tmp/agent"
for f in auth.json models.json settings.json; do
  cp "$HOME/.pi/agent/$f" "$tmp/agent/$f" 2>/dev/null || true
done
export THEBE_RUNTIME=pi
export THEBE_HOST=127.0.0.1
export THEBE_PORT=18787
export THEBE_WEB_PORT=18789
export THEBE_TOKEN=1234
export THEBE_AGENT_DIR="$tmp/agent"
export THEBE_SESSION_DIR="$tmp/sessions"
export THEBE_AGENT_STORE_DIR="$tmp/store"
export THEBE_WORKSPACE_DIR="$tmp/workspace"
export THEBE_SOURCES=""
exec node "$root/dist/serve.js"
