# Ingest validator sandbox (Doc 04 zone 2). Validates and extracts an uploaded ZIP.
# Runs with NO network, a read-only root fs and no capabilities (see scripts/run-ingest-sandbox.sh).
#
# BUILD CONTEXT MUST BE THE REPO ROOT (the build needs packages/shared):
#   docker build -f workers/ingest-sandbox/Dockerfile -t audit-ingest-sandbox:local .
#
# Assumption (owned by sandbox-validator): `pnpm --filter @audit/ingest-sandbox build` runs tsup and
# emits ONE self-contained ESM bundle at workers/ingest-sandbox/dist/cli.js (all deps inlined,
# including @audit/shared and the zip reader). If tsup leaves deps external, the final stage
# fails at runtime with "Cannot find module"; fix the tsup config (noExternal), not this file.

# ---- build stage ------------------------------------------------------------------------------
# TODO(pin digest on first pull): add @sha256:<digest> after the tag.
FROM node:20.18.1-alpine3.20 AS build
WORKDIR /repo
# pnpm version matches "packageManager" in the root package.json.
RUN corepack enable && corepack prepare pnpm@9.0.0 --activate

# Manifests first so the install layer is cached until dependencies change.
# pnpm-lock.yaml does not exist until the first install is committed (glob keeps COPY from failing).
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml* ./
COPY packages/shared/package.json packages/shared/
COPY workers/ingest-sandbox/package.json workers/ingest-sandbox/
# TODO(pin on first install): once pnpm-lock.yaml is committed, add --frozen-lockfile.
RUN pnpm install --filter @audit/shared... --filter @audit/ingest-sandbox...

COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY workers/ingest-sandbox workers/ingest-sandbox
# Shared first: the sandbox bundle imports its limits and rejection codes.
RUN pnpm --filter @audit/shared build && pnpm --filter @audit/ingest-sandbox build

# ---- final stage ------------------------------------------------------------------------------
# TODO(pin digest on first pull): add @sha256:<digest> after the tag.
FROM node:20.18.1-alpine3.20
# Unprivileged user, same uid the run scripts pass with --user.
RUN addgroup -g 65532 -S sandbox && adduser -u 65532 -S -G sandbox -H -s /sbin/nologin sandbox
# ONLY the bundle: no node_modules, no sources, no package manager state.
# Copied as .mjs: the bundle is ESM (tsup format esm) and there is no package.json beside it, so a
# plain .js would be loaded as CommonJS by Node 20 and fail on the first import.
COPY --from=build --chown=root:root /repo/workers/ingest-sandbox/dist/cli.js /app/cli.mjs
USER 65532:65532
WORKDIR /out
ENV NODE_ENV=production
# Inputs: /in/upload.zip (read-only mount). Outputs: /out/tree and /out/manifest.json (writable mount).
ENTRYPOINT ["node","/app/cli.mjs","--zip","/in/upload.zip","--out","/out/tree","--manifest","/out/manifest.json"]
