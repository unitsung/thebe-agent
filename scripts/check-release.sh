#!/usr/bin/env bash
#
# Deterministic release check: typecheck, lint, format, build, full test suite, smoke test.
#
# usage: bash scripts/check-release.sh [--no-smoke]

set -euo pipefail
cd "$(dirname "$0")/.."

with_smoke=1
for arg in "$@"; do
  case "$arg" in
    --no-smoke) with_smoke=0 ;;
    --help)
      sed -n '2,10p' "$0"
      exit 0
      ;;
    *)
      echo "unknown argument: $arg" >&2
      exit 2
      ;;
  esac
done

bin=node_modules/.bin
if [ ! -x "$bin/tsc" ] || [ ! -x "$bin/tsdown" ] || [ ! -x "$bin/vite" ] || [ ! -x "$bin/vitest" ] || [ ! -x "$bin/oxlint" ] || [ ! -x "$bin/oxfmt" ]; then
  echo "missing local binaries under $bin." >&2
  echo "install dependencies first, for example:" >&2
  echo "  npm ci" >&2
  exit 1
fi

echo "== typecheck: $bin/tsc --noEmit && $bin/tsc -p web/tsconfig.json --noEmit"
"$bin/tsc" --noEmit
"$bin/tsc" -p web/tsconfig.json --noEmit

echo "== lint: $bin/oxlint"
"$bin/oxlint"

echo "== format: $bin/oxfmt --check"
"$bin/oxfmt" --check

echo "== build: npm run build"
npm run build

echo "== test: $bin/vitest run"
"$bin/vitest" run

if [ "$with_smoke" = "1" ]; then
  echo "== smoke: node scripts/smoke.mjs"
  node scripts/smoke.mjs
  echo "== notification smoke: node scripts/smoke-notifications.mjs"
  node scripts/smoke-notifications.mjs
  echo "== inspection approval smoke: node scripts/smoke-inspection-incidents.mjs"
  node scripts/smoke-inspection-incidents.mjs
fi

echo "== release check OK"
