#!/bin/sh
# Docker start (see DOCKER.md, "Migrations").
# - DATABASE_SYNCHRONIZE=true (the local Compose default in .env.example):
#   the app builds the schema itself; the migrations assume an existing
#   schema, so they don't run here.
# - Otherwise (a database kept by migrations, as on Render): apply pending
#   migrations first, then start, so a rebuilt image never runs on an older
#   schema. A failed migration exits and the app doesn't start.
set -e
if [ "$DATABASE_SYNCHRONIZE" = "true" ]; then
  exec node dist/main
fi
node node_modules/typeorm/cli.js migration:run -d dist/data-source.js
exec node dist/main
