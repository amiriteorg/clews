#!/bin/sh
# Copy the app to a machine in place of the last one and build it there. The new one starts beside the old one, which goes only
# once the new one answers, so nobody finds the site down. If it never does, the old one stays.
# Leads and checked links stay where they are, in /opt/clews/data.
#   sh deploy/push.sh root@your-server
set -e
cd "$(dirname "$0")/.."
tar cf - package.json package-lock.json Dockerfile .dockerignore src web brand | ssh -o BatchMode=yes "$1" 'mkdir -p /opt/clews/app && cd /opt/clews/app && rm -rf src web brand && tar xf - -C /opt/clews/app && docker build -q -t clews:latest .'
scp -q deploy/compose.yml "$1:/opt/clews/compose.yml"
ssh -o BatchMode=yes "$1" 'sh -s' <<'THERE'
set -e
cd /opt/clews
old=$(docker compose ps -q app)
if [ -n "$old" ]; then
  docker compose --progress quiet up -d --no-deps --no-recreate --scale app=$(($(echo "$old" | wc -l) + 1)) app
  new=$(docker compose ps -q app | grep -vF "$old")
  n=0
  until [ "$(docker inspect -f '{{.State.Health.Status}}' "$new")" = healthy ]; do
    n=$((n + 1))
    if [ $n -gt 180 ] || [ "$(docker inspect -f '{{.State.Running}}' "$new")" != true ]; then
      docker logs --tail 20 "$new"; docker rm -f "$new" >/dev/null; echo "The new one never answered. The old one is still running."; exit 1
    fi
    sleep 1
  done
  docker stop $old >/dev/null; docker rm $old >/dev/null
  echo "The new one took over after $n s."
fi
docker compose --profile public up -d --no-recreate 2>&1 | tail -1
THERE
