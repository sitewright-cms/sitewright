#!/usr/bin/env bash
# A throwaway SFTP server on DinD for the capture slot's "Studio server" deploy target (atmoz/sftp, user `northwind`,
# chrooted, writes under /upload). Prints the exports seed-batch2.mjs reads:
#   eval "$(./sftp-up.sh)"        ./sftp-up.sh down
# The slot's container reaches it on the docker bridge, at the server container's own address.
set -euo pipefail
NAME=sw-sftp-capture
# Pinned by digest (atmoz/sftp:alpine as of 2026-11-29). The throwaway user's password is an argument of the container,
# so `docker inspect` shows it: fine for a server that holds a demo copy for an hour, never for anything real.
IMAGE='atmoz/sftp:alpine@sha256:c5fb9e4beb8b7054a4c0b65c5e11df47cc20da95ad6002e88aecff62bab06372'
if [ "${1:-}" = down ]; then docker rm -f "$NAME" >/dev/null 2>&1 || true; exit 0; fi
if ! docker inspect "$NAME" >/dev/null 2>&1; then
  PW="$(head -c 18 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 20)"
  docker run -d --name "$NAME" "$IMAGE" "northwind:${PW}:1001::upload/northwind" >/dev/null
  docker exec "$NAME" sh -c 'echo "$1" > /root/.capture-pw && chmod 600 /root/.capture-pw' sh "$PW"
fi
for _ in $(seq 1 30); do docker exec "$NAME" sh -c 'test -s /etc/ssh/ssh_host_ed25519_key.pub' 2>/dev/null && break; sleep 1; done
echo "export SFTP_HOST=$(docker inspect "$NAME" --format '{{.NetworkSettings.IPAddress}}')"
echo "export SFTP_PASSWORD=$(docker exec "$NAME" cat /root/.capture-pw)"
