# syntax=docker/dockerfile:1
#
# One Dockerfile, four targets:
#   docker build --target ingest  -t agentscope-ingest  .
#   docker build --target worker  -t agentscope-worker  .
#   docker build --target migrate -t agentscope-migrate .   (worker image, runs DB migrations)
#   docker build --target web     -t agentscope-web     .
#
# Workspace packages ship TypeScript source (no build step), so ingest/worker/migrate run
# under tsx (Node's built-in type stripping can't handle parameter properties).
# The web app is a Next.js "standalone" build.

ARG NODE_VERSION=22
ARG TSX_VERSION=4.23.15

# ---------------------------------------------------------------------------
FROM node:${NODE_VERSION}-alpine AS base
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=true \
    NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /app

# Download every package once from the lockfile (cached until the lockfile changes).
FROM base AS source
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN corepack install
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm fetch --frozen-lockfile
COPY . .

# ---------------------------------------------------------------------------
# Pruned tree for one app: production node_modules + only the workspace packages it
# depends on, assembled in /out. (pnpm fetch filled node_modules with everything, so
# start clean.)
FROM source AS ingest-deps
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    rm -rf node_modules && \
    pnpm install --prefer-offline --frozen-lockfile --prod --filter "@agentscope/ingest..." && \
    mkdir /out && cp -a package.json node_modules /out/ && \
    for dir in $(pnpm --filter "@agentscope/ingest..." ls --depth -1 --parseable); do \
      rel="${dir#/app/}"; mkdir -p "/out/$(dirname "$rel")" && cp -a "$dir" "/out/$rel"; \
    done

FROM source AS worker-deps
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    rm -rf node_modules && \
    pnpm install --prefer-offline --frozen-lockfile --prod --filter "@agentscope/worker..." && \
    mkdir /out && cp -a package.json node_modules /out/ && \
    for dir in $(pnpm --filter "@agentscope/worker..." ls --depth -1 --parseable); do \
      rel="${dir#/app/}"; mkdir -p "/out/$(dirname "$rel")" && cp -a "$dir" "/out/$rel"; \
    done

# ---------------------------------------------------------------------------
# Shared runtime for the TypeScript services: Node + tsx, non-root.
FROM node:${NODE_VERSION}-alpine AS node-runtime
ARG TSX_VERSION
ENV NODE_ENV=production
RUN npm install -g "tsx@${TSX_VERSION}" && npm cache clean --force && rm -rf /root/.npm
WORKDIR /app
USER node

FROM node-runtime AS ingest
COPY --from=ingest-deps --chown=node:node /out /app
WORKDIR /app/apps/ingest
ENV INGEST_PORT=4000
EXPOSE 4000
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${INGEST_PORT}/health" >/dev/null || exit 1
CMD ["tsx", "src/server.ts"]

FROM node-runtime AS worker
COPY --from=worker-deps --chown=node:node /out /app
WORKDIR /app/apps/worker
CMD ["tsx", "src/main.ts"]

# One-shot: Postgres migrations, plus ClickHouse DDL when CLICKHOUSE_URL is set.
# Same layers as the worker image (it already contains @agentscope/db).
FROM worker AS migrate
WORKDIR /app/packages/db
CMD ["tsx", "src/scripts/migrate.ts"]

# ---------------------------------------------------------------------------
FROM source AS web-build
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    rm -rf node_modules && \
    pnpm install --prefer-offline --frozen-lockfile --filter "@agentscope/web..."
# lib/server.ts needs DATABASE_URL at import time; nothing connects during the build.
RUN DATABASE_URL=postgres://build:build@127.0.0.1:1/build \
    REDIS_URL=redis://127.0.0.1:1 \
    BETTER_AUTH_SECRET=build-time-placeholder-0000000000000000000000000000000 \
    pnpm --filter @agentscope/web build

FROM node:${NODE_VERSION}-alpine AS web
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000
WORKDIR /app
COPY --from=web-build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=web-build --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/login" >/dev/null || exit 1
CMD ["node", "apps/web/server.js"]
