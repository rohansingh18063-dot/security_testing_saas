# @audit/ingest-worker

Trusted host process for Zone 2 (ingestion). It consumes the BullMQ queue `ingest`, and for each uploaded ZIP:

1. downloads it from bucket `uploads` into a private temp dir (mode 0700), capped at `INGEST_LIMITS.maxZipBytes + 1`;
2. runs the validator container (`audit-ingest-sandbox:local`, network none) and zod-parses `out/manifest.json`;
3. if accepted, runs the antivirus container (`audit-clamav:local`, network none) over `out/tree`;
4. if clean, packs the tree to `tar.gz` (regular files and directories only, `portable`), uploads it to bucket `workspaces` at `tenants/{orgId}/snapshots/{uuid}.tar.gz`;
5. POSTs the result to `API_INTERNAL_URL/v1/internal/ingest/result` with the job's signed token in `x-ingest-token` (retries on network errors and 5xx, not on 4xx);
6. always deletes the temp dir.

## Security model

- The worker never executes, imports or shells out on extracted content. Containers are started with an argument array (`shell: false`). Paths on the host are built only from trusted constants under the temp dir, never from names in the archive or manifest.
- **The worker has no database credentials by design.** It can only reach Redis, S3 and the API's internal endpoint; the API alone writes to Postgres.
- Containers run with `--network none --read-only --cap-drop ALL --security-opt no-new-privileges --user 65532:65532`, pid/memory/cpu limits and a `noexec` tmpfs. A wall-clock timeout kills the named container with `docker kill`.
- Logs contain job ids, status and duration only.

> **WARNING: access to the docker socket is root-equivalent.** Anyone who can start containers can mount the host filesystem. In production run this worker on a dedicated VM that holds nothing else of value, or use rootless Docker (or userns-remap). Rootless docker also lets the worker delete files created by uid 65532 in the temp dir; with rootful docker, cleanup of sandbox-owned files can fail (it is logged, and a periodic job should purge old `INGEST_TMP_DIR` entries).

## Configuration

| Variable | Default | Notes |
| --- | --- | --- |
| `REDIS_URL` | required | BullMQ connection |
| `S3_ENDPOINT`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` | required | same names as the API |
| `S3_REGION` | `us-east-1` | |
| `S3_BUCKET_UPLOADS`, `S3_BUCKET_WORKSPACES` | `uploads`, `workspaces` | |
| `API_INTERNAL_URL` | `http://localhost:4000` | |
| `INGEST_TMP_DIR` | required | must be on a disk Docker can bind-mount |
| `DOCKER_BIN` | `docker` | |
| `CLAMAV_DB_DIR` | required | host dir with the ClamAV signature DB, mounted read-only |
| `INGEST_CONCURRENCY` | `2` | |
| `SANDBOX_IMAGE`, `CLAMAV_IMAGE` | `audit-ingest-sandbox:local`, `audit-clamav:local` | |

The API and worker must share the same `INGEST_JOB_SECRET` only on the API side: the worker never sees the secret, it just forwards the token it was handed in the job.

## Running

```
pnpm --filter @audit/ingest-worker start
```

This needs the two images built, a reachable Redis and MinIO, and a user that may run `docker`.

## Assumptions about the scan image

`audit-clamav:local` runs its ENTRYPOINT (`scan.sh`, no extra args; tree at `/scan`, signature DB at `/db`) and writes `{"result":"clean"|"infected"|"error","infected":[...]}`. The worker pre-creates `av.json` and bind-mounts only that file read-write. A missing, empty or malformed result is treated as a scan error, never as clean.
