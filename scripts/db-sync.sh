#!/usr/bin/env bash
# Loads data into the full Docker stack (docker-compose.yml) and restarts the backend.
#   npm run db:sync                  pull a fresh dump from Neon, then restore it
#   npm run db:sync:dump             restore the newest dump in db_dumps/
#   npm run db:sync:dump -- <file>   restore that dump
# Neon is only read, never written. Local data is replaced.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ "${1:-}" = "--dump" ]; then
  shift
else
  bash scripts/db-pull.sh neon
fi

DB_COMPOSE_FILE=docker-compose.yml bash scripts/db-restore.sh "$@"

if [ -n "$(docker compose ps -q backend 2>/dev/null)" ]; then
  docker compose restart backend
  echo "Backend restarted against the restored data."
else
  echo "Backend is not running. Start it with: docker compose up -d --build"
fi
