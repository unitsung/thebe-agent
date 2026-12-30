#!/bin/sh
set -eu

# Keep peer discovery and the temporary Web UI inside a loopback-only Linux namespace.
export THEBE_TEST_QBITTORRENT_NOX="${THEBE_TEST_QBITTORRENT_NOX:-$(command -v qbittorrent-nox || true)}"
test -x "$THEBE_TEST_QBITTORRENT_NOX" || { echo "Set THEBE_TEST_QBITTORRENT_NOX to a qBittorrent 5.x binary." >&2; exit 1; }
THEBE_TEST_QBITTORRENT_NOX=$(realpath "$THEBE_TEST_QBITTORRENT_NOX")
exec unshare --user --map-root-user --net sh -ec '
  ip link set lo up
  exec node_modules/.bin/vitest run tests/app/services/download-control.test.ts -t "live qBittorrent" --reporter=verbose
'
