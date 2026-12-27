# syntax=docker/dockerfile:1
#
# Authentication Service — multi-stage production-style image.
#
# Stages:
#   base     – pinned Node.js LTS (Debian slim matches Prisma's openssl engine target)
#   deps     – full dependency install (includes dev deps for build + migrations)
#   build    – Prisma client generation + TypeScript compile, then prune dev deps
#   migrator – one-shot image running `prisma migrate deploy` before the service starts
#   runtime  – minimal runtime image, runs as the unprivileged `node` user
#
# No secrets are baked into the image; all configuration comes from environment
# variables supplied by Docker Compose.

FROM node:24.24.0-bookworm-slim AS base
WORKDIR /app
ENV NPM_CONFIG_UPDATE_NOTIFIER=false \
    NPM_CONFIG_FUND=false \
    NPM_CONFIG_FETCH_RETRIES=5 \
    NPM_CONFIG_FETCH_RETRY_MINTIMEOUT=20000 \
    NPM_CONFIG_FETCH_TIMEOUT=300000 \
    NODE_OPTIONS=--dns-result-order=ipv4first
# Prisma's query engine needs OpenSSL at runtime; ca-certificates supports future TLS use.
RUN apt-get update \
    && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

FROM base AS deps
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --ignore-scripts

FROM deps AS build
COPY tsconfig.json tsconfig.build.json ./
COPY prisma ./prisma
COPY src ./src
RUN npx prisma generate \
    && npm run build \
    && npm prune --omit=dev

FROM base AS migrator
ENV NODE_ENV=production
# Copy node_modules with node ownership: Prisma's migration engine refuses to
# run if its engines directory is not writable by the current user.
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json ./
COPY --chown=node:node prisma ./prisma
# The migration service only runs `prisma migrate deploy`; the auth-service
# waits for it to exit successfully via Compose's service_completed_successfully.
USER node
CMD ["npx", "prisma", "migrate", "deploy"]

FROM base AS runtime
ENV NODE_ENV=production \
    PORT=4001
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/prisma ./prisma
COPY --chown=node:node scripts/promote-admin.mjs ./scripts/promote-admin.mjs
COPY --chown=node:node package.json ./
USER node
EXPOSE 4001
CMD ["node", "dist/server.js"]
