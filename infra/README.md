# Local infrastructure

Docker Compose stack for local development. It holds local fixtures only. Never load real customer data or real credentials into it.

## Services

| Service | Image | Port (127.0.0.1 only) | Used for |
|---|---|---|---|
| postgres | postgres:16 | 5432 | Main database (`audit`, user `audit`). Tenant data, audits, findings. |
| redis | redis:7 | 6379 | Job queue and short-lived state. |
| s3 | rustfs/rustfs (container `audit-s3-rustfs`; pin a digest) | 9000 (S3 API), 9001 (console) | S3-compatible storage for uploads, workspaces and reports. |
| s3-init | chainguard minio-client (mc, S3 client only) | none | One-shot: creates buckets `uploads`, `workspaces`, `reports`, then exits. |

All ports bind to `127.0.0.1`, so nothing is reachable from your network.

Postgres roles (created by `postgres/init/00-roles.sql`):
- `audit_migrator` runs migrations and owns the tables.
- `audit_app` is the API runtime role. It is not a superuser, not BYPASSRLS, and must never own tables. RLS policies arrive in Sprint 1.

The role passwords in that file are fake dev values. Match them in `DATABASE_URL` (app) and in your migration config (migrator).

## Start and stop

- Linux/macOS/Git Bash: `scripts/dev-up.sh`, `scripts/dev-down.sh`
- Windows PowerShell: `scripts/dev-up.ps1`, `scripts/dev-down.ps1`

`dev-up` copies `.env.example` to `.env` if `.env` is missing, then runs
`docker compose -f infra/docker-compose.yml --env-file .env up -d`.

rustfs console: http://localhost:9001 (log in with `S3_ACCESS_KEY` / `S3_SECRET_KEY` from `.env`).

## Resetting data

Stopping keeps data. To wipe everything (database and buckets):

    docker compose -f infra/docker-compose.yml --env-file .env down -v

`dev-down` with `--volumes` (sh) or `-Volumes` (ps1) does the same. The init SQL only runs on an empty Postgres volume, so after changing `00-roles.sql` you must reset the volume.

## Existing Postgres volume must be recreated

`postgres/init/00-roles.sql` (the `audit_migrator` and `audit_app` roles) only runs when the Postgres data volume is empty. If you already started this stack before the role setup changed, your old volume keeps the old roles and the new setup is silently skipped. Recreate the volume (this deletes all local database and bucket data):

    docker compose -f infra/docker-compose.yml down -v

Then start the stack again with `scripts/dev-up.sh` or `scripts/dev-up.ps1`. If `.env` is not picked up, add `--env-file .env` to the command.

## Notes

- Image tags are pinned by tag only. TODO(pin on first install/pull): record digests after the first pull.
- Scanner containers are not part of this stack; they are launched on demand by the worker with no network access.
