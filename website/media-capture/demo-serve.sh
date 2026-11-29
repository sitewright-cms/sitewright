#!/usr/bin/env bash
# Serves the demo copy that `seed-batch2.mjs demo` deployed to the capture SFTP server, on this machine:
#   ./demo-serve.sh [port]   (default 8765; prints the URL)     ./demo-serve.sh stop
# The site is copied out of the SFTP container and served from its root, as GitHub Pages would.
set -euo pipefail
PORT="${1:-8765}"
DIR="${TMPDIR:-/tmp}/sw-demo-copy"
PIDF="$DIR.pid"
if [ "$PORT" = stop ]; then [ -f "$PIDF" ] && kill "$(cat "$PIDF")" 2>/dev/null; rm -rf "$DIR" "$PIDF"; exit 0; fi
[ -f "$PIDF" ] && kill "$(cat "$PIDF")" 2>/dev/null || true
rm -rf "$DIR" && mkdir -p "$DIR"
docker cp sw-sftp-capture:/home/northwind/upload/northwind/. "$DIR/" >/dev/null
( cd "$DIR" && exec python3 -m http.server "$PORT" --bind 127.0.0.1 >/dev/null 2>&1 ) &
echo $! > "$PIDF"
sleep 1
echo "http://127.0.0.1:$PORT/"
