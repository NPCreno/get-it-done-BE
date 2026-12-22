# syntax=docker/dockerfile:1
#
# Image for local Compose and any Docker host. Render does NOT use this file:
# it runs the Node runtime with the build and start commands in CLAUDE.md.
#
# Base image pinned by version and digest, so a rebuild never pulls a
# different Node or Alpine. Bump both together (docker pull node:22-alpine,
# then docker image inspect --format '{{index .RepoDigests 0}}').
ARG NODE_IMAGE=node:22.24.0-alpine3.25@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400

# ---- base: pnpm and the lockfile only ----
FROM ${NODE_IMAGE} AS base
RUN npm install -g pnpm@11.28.9
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./

# ---- build: all dependencies, compile to dist/ ----
FROM base AS build
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

# ---- deps: production dependencies only ----
FROM base AS deps
RUN pnpm install --frozen-lockfile --prod

# ---- production: runtime only, non-root, read-only app files ----
FROM ${NODE_IMAGE} AS production
# The app runs on node alone (scripts/docker-start.sh), so drop the package
# managers that ship with the base image: less to patch, less to abuse.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
      /opt/yarn* /usr/local/bin/yarn /usr/local/bin/yarnpkg
WORKDIR /app
# Owned by root and only readable by the app user, so a compromised process
# can't rewrite its own code or dependencies.
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY scripts/docker-start.sh ./scripts/docker-start.sh
# NODE_ENV is deliberately not set here: local Compose runs development
# (DATABASE_SYNCHRONIZE=true); a production host sets NODE_ENV=production.
USER node
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||8000)+'/').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
# Synchronize mode (local Compose default) starts the app as before; a
# migrations-kept database gets pending migrations first (scripts/docker-start.sh).
CMD ["sh", "scripts/docker-start.sh"]
