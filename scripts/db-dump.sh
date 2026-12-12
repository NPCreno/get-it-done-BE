#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

# Which compose file holds the database: docker-compose.dev.yml (database only, the default)
# or docker-compose.yml (full stack, the one the backend container uses).
COMPOSE_FILE_DB="${DB_COMPOSE_FILE:-docker-compose.dev.yml}"

mkdir -p db_dumps
OUT="db_dumps/local_$(date +%Y-%m-%d_%H%M).dump"
TMP="$OUT.tmp"
trap 'rm -f "$TMP"' EXIT

docker compose -f "$COMPOSE_FILE_DB" up -d --wait postgres
docker compose -f "$COMPOSE_FILE_DB" exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$TMP"
mv "$TMP" "$OUT"
echo "Saved $OUT"
