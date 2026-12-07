# Applying the scan speedups (2026-12-01)

All timings below were measured on this machine (docker VM about 3.8 GB RAM) with the stack otherwise idle.
Sample sizes are small (noted per item); no number here is an estimate. No git commits were made.
synora-* containers and host ports 5432/6379 were not touched.

## 1. rustfs (compose `s3`)

- `docker compose up -d s3 s3-init` first failed: container name `audit-s3-rustfs` was already used by the hand-started
  container. I removed that container (`docker rm -f audit-s3-rustfs`; data is in the named volume, not the container) and ran compose again.
- Compose warns that volume `audit_rustfs_data` was not created by compose; harmless, it was reused. Data kept:
  the earlier `reports/tenants/...` objects are still listed after the recreate.
- `s3` became healthy (new compose healthcheck works). `s3-init` (cgr.dev/chainguard/minio-client) ran, exited 0 and printed
  "Bucket created successfully" for uploads, workspaces, reports. The image was already local, so pullability is still not tested.
  (The message says "created" although buckets already held data; objects were intact, so `--ignore-existing` just prints that.) No compose fix was needed.

## 2. ClamAV clamd

- Rebuilt `audit-clamav:local`, started `infra/docker-compose.clamd.yml` (project `audit-clamd`).
- Defect found and fixed (docs only): `.env` has `CLAMAV_DB_DIR=./.cache/clamav-db`; compose resolves that against `infra/`,
  so clamd mounted an empty dir and restart-looped ("No supported database files found"). Running with an absolute
  `CLAMAV_DB_DIR` fixed it. I added a comment to `infra/docker-compose.clamd.yml` rather than change behaviour. Also removed the empty `infra/.cache` dir docker created.
- `CLAMD_SOCKET_VOLUME=audit-clamd-sock` added to `.env` and `.env.example`; ingest-worker restarted.
- clamd after restart: healthy within 21 s (DB already in page cache; the earlier note measured about 2 min cold), about 945 MiB resident.
- Real uploads through the API (zips built in memory, `scratchpad/up.mjs`, tiny 2-file tree):

| Path | Upload to final status |
|---|---|
| legacy clamscan (CLAMD unset) clean | 35.0 s, then 21.4 s (second upload, which contained my mistyped non-EICAR file; also scanned clean) |
| clamd clean | 1.6, 2.7, 1.6, 2.2, 2.2, 1.6 s (6 uploads) |
| real smoke fixtures through clamd (ingest worker log) | 2.4 to 2.8 s per upload (6 uploads); before, the Phase 2 run logged 27 to 80 s |

- Clean zip: `accepted`. Stopped clamd: clean zip ended `error` (fail closed), 2.2 s. Restarted clamd: clean `accepted` again.
- EICAR zip: NOT `rejected`; it ended `error`. Cause confirmed: Windows Defender detects and deletes
  `sub/eicar.com` in `.cache/ingest/ingest-*/out/tree` (Get-MpThreatDetection lists those paths at 18:35:40), so the scanner hits a vanished file and fails closed.
  That is safe but it means EICAR cannot prove the infected path on this host (already in HANDOFF item 9). I did not add a Defender exclusion (needs admin, changes the machine).
  Note: an early EICAR upload that came back `accepted` was my script bug (a lost backslash made it not EICAR); not a pipeline fault.
- To prove detection end to end I temporarily added a custom ClamAV signature (`zz-audit-test.ndb`, harmless marker string) to the DB dir,
  restarted clamd, uploaded a zip containing the marker: `rejected` / `malware_detected`, twice (2.1 s and 1.6 s); clean zips still `accepted`.
  The signature file was then deleted and clamd restarted.
- Legacy clamscan path was only measured on the 2-file tree (above); I did not re-measure it on the larger fixtures. The hung-clamd timeout path was not tested.

## 3. Trivy

Code (workers/audit-worker):
- `src/sandbox/container.ts`: `ScannerArgsOpts` gains `scratchTarget` (anonymous docker volume, writable, removed by `--rm`) and
  `volumeMounts` (named volumes, always read-only). Mount targets are validated; `/scan`, `/out`, `/tmp`, `/` and duplicates are refused, volume names must match the container-name pattern.
- `src/runners/dependencies.ts`: mounts `scratchTarget: '/work'`, and when `TRIVY_DB_VOLUME` is set mounts that volume read-only at `/db-ro` instead of the host dir (the host dir is still checked for DB presence).
- `src/config.ts`: optional `TRIVY_DB_VOLUME` (also in the scanner config subset).
- Tests: 2 new in `container.test.ts` (volume/scratch args; rejections), 1 new + 1 extended in `dependencies.test.ts`.
- `pnpm typecheck` clean; `pnpm test` in workers/audit-worker: 430 passed, 4 skipped (27 files). No `lint` script exists in this package.
- Rebuilt `audit-scanner-trivy:local` (contains `/work` and the updated scan.sh). DB volume created with `scripts/trivy-db-to-volume.sh` (29 s, one-time).
  `.env` has `TRIVY_DB_VOLUME=audit-trivy-db`; `.env.example` has it commented. No anonymous volumes leaked (the 4 anonymous ones listed are from Nov 12).

Timings (full standard audit of fixtures/vuln-express-shop via the API; module 05 from startedAt/finishedAt):

| Config | Module 05 | Whole audit |
|---|---|---|
| Before (host bind copy), 2 runs | 46.8 s (second run; first run did not record module times) | 64.2 s, 66.3 s |
| /work scratch volume, DB from host bind, 1 run | 24.1 s | 44.1 s |
| /work + DB volume, 5 runs | 8.0, 61.8, 7.1, 10.1, 10.9 s | 28.7, 81.4, 26.7, 29.8, 30.9 s |

The 61.8 s run is an unexplained outlier (nothing else of mine was running; likely host disk or VM contention). Median of the five is 10.1 s.

## 4. Smoke tests (against the restarted stack with all of the above active)

- `node scripts/e2e-smoke.mjs`: 85 checks, 85 pass, 0 fail (69 s).
- `node scripts/e2e-smoke-phase2.mjs`: 201 checks, 201 pass, 0 fail (163 s). It needed the fake GitHub on 4510 and a second API on 4001 (started like `.cache/p2e2e/start.sh`); `API_LOG`/`GH_API_LOG` pointed at this run's logs.
- The API had to be rebuilt first (`apps/api/dist` was missing).

## State left running
Postgres, Redis, rustfs, clamd (project `audit-clamd`), API 4000 and 4001, fake-github 4510, web 3000, ingest-worker, audit-worker. Logs: `.cache/logs/{api,ingest,audit,web,ap-*}.log`.
Leftover images: `audit-clamav:clamd-test`, `audit-scanner-trivy:work-test` (from the earlier test).
