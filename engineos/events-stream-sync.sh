#!/bin/sh
# EngineX 5.4.0.3, upstream 7d160d6b8d3b55f6933350c01149778d9c2df0cf
# Apply events-requests.patch and build ./cmd/enginex-suite for linux/arm GOARM=7.
set -eu
base=$(dirname "$0")
card=/media/FCC3-102D
db="$card/Engine Library/Database2/m.db"
mounted() {
    grep -q " $card " /proc/mounts && [ -s "$db" ]
}
n=0
while ! mounted && [ "$n" -lt 8 ]; do n=$((n+1)); sleep 1; done
if mounted; then
    exec "$base/events/enginex-suite" stream-sync --database "$db" --downloads "$card/Music/Stream" "$@"
fi
# The service selects its library at startup. Rebind once on late insertion.
(
    until mounted; do sleep 3; done
    sleep 2
    if mounted; then systemctl --no-block restart enginex-stream-sync.service; fi
) </dev/null >/dev/null 2>&1 &
exec "$base/events/enginex-suite" stream-sync "$@"
