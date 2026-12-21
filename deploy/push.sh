#!/bin/sh
# Copy the app to a machine in place of the last one, build it there and restart it. Leads and checked links stay where they are, in /opt/clews/data.
#   sh deploy/push.sh root@your-server
set -e
cd "$(dirname "$0")/.."
tar cf - package.json package-lock.json Dockerfile .dockerignore src web brand | ssh -o BatchMode=yes "$1" 'mkdir -p /opt/clews/app && cd /opt/clews/app && rm -rf src web brand && tar xf - -C /opt/clews/app && cd /opt/clews/app && docker build -q -t clews:latest .'
scp -q deploy/compose.yml "$1:/opt/clews/compose.yml"
ssh -o BatchMode=yes "$1" 'cd /opt/clews && docker compose --profile public up -d 2>&1 | tail -2'
