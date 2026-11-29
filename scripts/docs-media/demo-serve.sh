#!/usr/bin/env bash
# Serves the demo copy that `seed-batch2.mjs demo` deployed to the capture SFTP server, on this machine:
#   ./demo-serve.sh [port]   (default 8765; prints the https URL)     ./demo-serve.sh stop
# The site is copied out of the SFTP container and served from its root, as GitHub Pages would.
set -euo pipefail
PORT="${1:-8765}"
# Under out/ (git-ignored, the user's own), not a predictable path in a shared /tmp: it holds the TLS key.
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/out/demo-copy"
PIDF="$DIR.pid"
if [ "$PORT" = stop ]; then [ -f "$PIDF" ] && kill "$(cat "$PIDF")" 2>/dev/null; rm -rf "$DIR" "$PIDF" "$DIR.pem"; exit 0; fi
if [ -f "$PIDF" ]; then kill "$(cat "$PIDF")" 2>/dev/null || true; fi
rm -rf "$DIR" && mkdir -p "$DIR"
docker cp sw-sftp-capture:/home/northwind/upload/northwind/. "$DIR/" >/dev/null
# HTTPS (a throwaway self-signed certificate; the browser is told to accept it): the cart hands a buyer only to an
# https address, so a demo checkout's "payment" step needs the site on https, as GitHub Pages serves it.
CERT="$DIR.pem"
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=127.0.0.1 -keyout "$CERT" -out "$CERT" >/dev/null 2>&1
( cd "$DIR" && exec python3 -c 'import http.server,ssl,sys
s=http.server.ThreadingHTTPServer(("127.0.0.1",int(sys.argv[1])),http.server.SimpleHTTPRequestHandler)
c=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);c.load_cert_chain(sys.argv[2])
s.socket=c.wrap_socket(s.socket,server_side=True);s.serve_forever()' "$PORT" "$CERT" >/dev/null 2>&1 ) &
echo $! > "$PIDF"
sleep 1
echo "https://127.0.0.1:$PORT/"
