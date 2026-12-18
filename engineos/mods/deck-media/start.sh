#!/bin/sh
set -eu
umask 077
mod_dir=$(CDPATH='' cd "$(dirname "$0")" && pwd)
state="${ENGINEX_MOD_STATE:-/data/enginex/mods-state}/deck-media"
case "$(uname -m)" in
  armv7*|armv8l) bin="$mod_dir/bin/deck-media-armv7" ;;
  *) exit 1 ;;
esac
pidfile="$state/helper.pid"

running() {
  [ -r "$pidfile" ] || return 1
  pid=$(cat "$pidfile")
  case "$pid" in ''|*[!0-9]*) return 1;; esac
  [ "$pid" -gt 1 ] || return 1
  [ "$(readlink "/proc/$pid/exe" 2>/dev/null)" = "$bin" ] || return 1
  kill -0 "$pid" 2>/dev/null
}

case "${1:-}" in
  start)
    [ -x "$bin" ] || { printf '%s\n' 'Deck Media helper unavailable' >&2; exit 1; }
    mkdir -p "$state"
    if running; then exit 0; fi
    nohup "$bin" serve -state "$state" </dev/null >/dev/null 2>&1 &
    pid=$!
    printf '%s\n' "$pid" > "$pidfile"
    # The optional companion starts in the background. Do not make Engine
    # boot wait for local HTTP readiness; callers can run the read-only health check.
    ;;
  stop)
    if running; then kill "$pid" 2>/dev/null || :; fi
    rm -f "$pidfile"
    ;;
  *) exit 2 ;;
esac
