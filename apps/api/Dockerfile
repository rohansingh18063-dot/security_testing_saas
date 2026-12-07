# Build context: repository root (pnpm workspace).
#   docker build -f apps/api/Dockerfile -t audit-api .
# TODO(pin on first pull): replace the tag with node:20.18.1-bookworm-slim@sha256:<digest>

FROM node:20.18.1-bookworm-slim AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable
WORKDIR /repo
# Manifests first for layer caching.
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml* ./
COPY apps/api/package.json apps/api/
COPY packages/shared/package.json packages/shared/
# TODO(pin on first install): commit pnpm-lock.yaml and switch to --frozen-lockfile
RUN pnpm install --filter @audit/api... --no-frozen-lockfile
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN pnpm --filter @audit/api build \
 && pnpm --filter @audit/api deploy --prod /out
# `pnpm deploy` needs `inject-workspace-packages=true` in .npmrc once @audit/shared is a dependency.

FROM node:20.18.1-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out/node_modules ./node_modules
COPY --from=build --chown=node:node /repo/apps/api/dist ./dist
COPY --from=build --chown=node:node /out/package.json ./package.json
USER node
EXPOSE 4000
CMD ["node", "dist/main.js"]
