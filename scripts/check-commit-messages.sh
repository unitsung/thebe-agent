#!/usr/bin/env bash
set -euo pipefail

term=claude

reject() {
  echo "Rejected $1. Remove '$term' from the commit subject, body and trailers (case-insensitive)." >&2
  exit 1
}

check_history() {
  local match
  match=$(git log -1 --format=%h --fixed-strings --regexp-ignore-case --grep="$term" "$1" --)
  if [[ -n "$match" ]]; then reject "commit $match"; fi
}

case "${1:-}" in
  --edit)
    message=$(cat "$2")
    shopt -s nocasematch
    if [[ "$message" == *"$term"* ]]; then reject "commit message"; fi
    ;;
  --push)
    while read -r _ oid _ _; do
      [[ "$oid" =~ ^0+$ ]] && continue
      check_history "$oid"
    done
    ;;
  --ci) check_history HEAD ;;
  *) echo "Usage: $0 --edit FILE | --push | --ci" >&2; exit 2 ;;
esac
