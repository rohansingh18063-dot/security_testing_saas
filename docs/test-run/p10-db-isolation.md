# p10: database and tenant isolation

## Results
- Services: postgres:16 (healthy, host 55432), redis:7 (healthy, 56379) via `docker compose -p audit -f infra/docker-compose.yml --env-file .env up -d postgres redis`.
- Migrations: `pnpm --filter @audit/api migrate` applied 0001-0015 cleanly on first run; second run: "database is up to date" (no-op). Re-run on a recreated volume after the 0010 edit: same.
- tests/tenant-isolation: first run 774 passed / 40 failed; final run 814/814 passed (13 files), `npx vitest run` with the .env values.

## Defects found
1. REAL (migration): `finding_transition_allowed` had no EXECUTE for audit_app (PUBLIC revoked by 0001 default privileges), so all findings status updates failed with 42501 (30 tests). Fixed in 0010 with an explicit GRANT.
2. Wrong tests (3 groups, 10 tests): unused bind param type (42P18) in matrix inserts; manifest leak assertion matched B's own seeded 'secret-' path; coverage-scores policy test counted owner policy migrator_all; expired-session test used a past expiry the function correctly rejects. See CONTRACT-CHANGES.md.
3. No RLS isolation defect found; no RLS assertion weakened (the manifest check now compares against A's exact path and also requires B to see rows).

## Needs the owner / environment issue
- MinIO images are no longer pullable: `minio/minio`, `minio/mc` (Docker Hub) and `quay.io/minio/*` all fail (pull access denied / 401), so `minio` and `minio-init` in the compose file cannot start. Compose still references them (unchanged). Stand-in running: container `audit-s3-rustfs` (image rustfs/rustfs:latest, S3 compatible) on 127.0.0.1:59000 (API) / 59001 (console), same fake credentials, buckets uploads/workspaces/reports created. Decide on a permanent replacement and pin it.
- Note: node_modules install for tests/tenant-isolation printed ERR_PNPM_IGNORED_BUILDS (esbuild); packages are installed and tests run fine.

## Connection settings (from .env, gitignored)
- DATABASE_URL=postgresql://audit_app:app_dev_password@localhost:55432/audit
- DATABASE_MIGRATION_URL=postgresql://audit_migrator:migrator_dev_password@localhost:55432/audit
- REDIS_URL=redis://localhost:56379
- S3_ENDPOINT=http://localhost:59000, S3_ACCESS_KEY=minio-local-fake-access, S3_SECRET_KEY=minio-local-fake-secret (path-style, region us-east-1)
- Load in Git Bash: `set -a; . .env; set +a`

## Run
- Migrate: `cd apps/api && pnpm run migrate`
- Isolation tests: `cd tests/tenant-isolation && npx vitest run` (needs DATABASE_URL and DATABASE_MIGRATION_URL in env)

## Reset (project 'audit' only)
```
docker compose -p audit -f infra/docker-compose.yml --env-file .env rm -sf postgres
docker volume rm audit_postgres_data
docker compose -p audit -f infra/docker-compose.yml --env-file .env up -d postgres
# wait for pg_isready, then: cd apps/api && pnpm run migrate
```
Init script infra/postgres/init/00-roles.sql only runs on an empty volume. Do not touch the owner's Postgres on 5432 / Redis on 6379.
