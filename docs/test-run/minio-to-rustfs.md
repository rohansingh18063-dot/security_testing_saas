# MinIO to rustfs (local object store)

Done (no container touched; read-only docker inspect, one curl to /health inside audit-s3-rustfs returned 200):
- infra/docker-compose.yml: `minio`/`minio-init` replaced by `s3` (rustfs/rustfs:latest, container_name audit-s3-rustfs, same env as the running container, volume rustfs_data = audit_rustfs_data under project `audit`, ports 59000/59001 on 127.0.0.1, curl /health healthcheck) and `s3-init` (mc mb for uploads, workspaces, reports).
- The running container had no healthcheck; the compose one is new.
- s3-init uses cgr.dev/chainguard/minio-client (only image available locally; distroless, so it uses MC_HOST_local and a single `mc mb` call). Not run; pullability unverified.
- .env.example: MINIO_*_HOST_PORT renamed S3_API_HOST_PORT / S3_CONSOLE_HOST_PORT (compose falls back to the old names, so an existing .env keeps working).
- Docs updated: README.md, infra/README.md, docs/HANDOFF.md, docs/known-unknowns.md; new docs/decisions/D-2026-32-rustfs-local-object-store.md (Proposed - owner to confirm).
- Validated only with `docker compose -f infra/docker-compose.yml config` (OK).

Caveats:
- `compose up` for `s3` will try to recreate audit-s3-rustfs (config drift); do it only after the e2e run finishes.
- scripts/dev-up.* needed no change (they run `up -d` for all services).
- Not edited (out of scope): code comments and other docs still mention MinIO, e.g. apps/api/src/storage, workers, .github/workflows/dogfood.yml, scripts/dogfood-audit.ps1, docs 04/10/11/14, other docs/test-run files.
- Existing .env (not edited) still has MINIO_* names; harmless.
