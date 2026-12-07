# Scan speedups: ClamAV (clamd) and Trivy

Nothing live was stopped, restarted or removed. All testing used new containers, new image tags and
temporary volumes (all removed afterwards). Timings were taken while the live end-to-end run was using
the same docker VM and disk, so absolute numbers are noisy.

## (a) ClamAV: long-running clamd, DB loaded once

Design
- `audit-clamd` container (infra/docker-compose.clamd.yml, project `audit-clamd`): runs `clamd`, `network_mode: none`
  (no network interface at all), read-only rootfs, cap-drop ALL, uid 65532, 2 GB limit, DB mounted read-only.
- Only channel in: a unix socket on the named volume `audit-clamd-sock`. No TCP listener exists. This is
  stricter than the suggested internal docker network (no IP path to clamd at all).
- Per upload the worker still starts a throwaway client container (`--network none`, read-only, tree mounted
  read-only, only av.json writable, no DB mount) running `scan-clamd.sh`: `clamdscan --stream` (INSTREAM over
  the socket). File content never touches a network.
- Fail closed (unassessed != clean): socket missing, clamd down or stopped, `clamdscan` exit 2, any `ERROR`
  line, missing summary trailer, or summary not showing `Infected files: 0` all give `"result":"error"`.
  A hung clamd hits the existing 300 s container timeout, which is an error. Oversized file (over
  StreamMaxLength 64M) makes INSTREAM fail, which is an error, not a pass.
- DB freshness: new `checkDbFreshness` in av-runner.ts runs before every scan on BOTH paths (clamd and legacy).
  It fails the scan when `freshclam.dat`/`daily.cvd` is older than `CLAMAV_MAX_DB_AGE_DAYS` (default 7, 0 disables)
  or missing. clamd re-reads the DB every 300 s (`SelfCheck`), so a refresh via scripts/clamav-update-db.* is picked
  up without a restart (sequential reload, scans wait during it).
- Opt in with env `CLAMD_SOCKET_VOLUME=audit-clamd-sock`. Unset = unchanged per-scan clamscan.

Files
- workers/clamav/clamd.conf, clamd-client.conf, scan-clamd.sh (new); workers/clamav/Dockerfile (same image, three roles by entrypoint; legacy default entrypoint unchanged)
- infra/docker-compose.clamd.yml (new, separate project; infra/docker-compose.yml untouched)
- workers/ingest-worker/src/av-runner.ts, config.ts, worker.ts (opt-in wiring + freshness gate), src/av-clamd.test.ts (new, 7 tests pass; tsc clean; existing sandbox-runner tests pass)

Measured (test image `audit-clamav:clamd-test`)
- Per-scan time via clamd: about 1.2 to 1.8 s for clean, empty and EICAR trees (EICAR detected as `Eicar-Test-Signature`, path `sub/eicar.com`). Baseline you reported: about 70 s per scan; I did not re-measure clamscan.
- One-time clamd startup (DB load): about 2 min under load (ready after ~123 s). Resident memory about 950 MB after load.
- Fail-closed verified: no socket gives `error`; clamd stopped with stale socket gives `error`.
- Not measured: a real end-to-end upload through the worker, and the hung-clamd timeout path (relies on existing timeout).

Caveat: docker VM has only about 3.8 GB RAM. clamd (about 1 to 1.4 GB) plus two concurrent legacy clamscan containers
(about 770 MB each) is tight. With the fast path on, the 1 GB clamscan containers disappear, so net memory is lower.

## (b) Trivy: avoid the slow copy

Finding: the DB cannot be used in place. Re-verified with Trivy 0.58.1: `--cache-dir /db-ro` on a read-only mount fails
(`failed to open db ... permission denied`, bolt opens it read-write); `--cache-backend memory` does not help. A shared
writable cache would let a scan modify the DB for later scans and serialises scans on the bolt lock, so I did not do that.
The copy stays (fresh private copy per scan, shared DB never writable), but its cost was reduced:
the slow part is the host bind mount (measured about 57 MB/s read, about 22 MB/s write to a bind).

Changes
- scan.sh: if a writable `/work` is mounted, the private copy goes there instead of `/out`. Dockerfile creates `/work` owned by uid 65532.
- scripts/run-trivy-scan.sh/.ps1: mount an anonymous per-scan volume at `/work` (removed with `--rm`). `run-trivy-scan.sh` also accepts `TRIVY_DB_VOLUME` (read-only DB from a docker volume).
- scripts/trivy-db-to-volume.sh (new): copies the host DB into a docker volume (atomic rename); rerun after each trivy-update-db.

Measured (same fixture, loaded host, one run each; test image `audit-scanner-trivy:work-test`)
- Baseline (DB from host bind, copy to host /out): 84 s
- /work scratch volume, DB from host bind: 47 s in one run (one earlier run exited rc=1 with no output under load, not diagnosed), 62 s in a repeat
- /work scratch volume plus DB read from a docker volume: 30 s (volume creation, one-time: 52 s)

## Needs a restart or follow-up to take effect
1. ClamAV fast path: build image (`docker build -t audit-clamav:local workers/clamav`, I only built `audit-clamav:clamd-test`), start `docker compose -p audit-clamd -f infra/docker-compose.clamd.yml up -d`, then restart the ingest-worker with `CLAMD_SOCKET_VOLUME=audit-clamd-sock`. The freshness gate (default 7 days) also only applies after the ingest-worker restarts; the current DB is dated 2026-12-01.
2. Trivy in the audit-worker: the audit-worker (outside my edit scope) starts the scanner with bind mounts only and cannot mount a volume, so the live pipeline gets no speed-up until it (a) rebuilds `audit-scanner-trivy` and (b) adds `--mount type=volume,target=/work` and optionally a DB volume at `/db-ro` in workers/audit-worker/src/sandbox/container.ts. Without that, scan.sh behaves exactly as before. Only the scripts (accuracy runs) benefit now.
3. Test artifacts left: images `audit-clamav:clamd-test`, `audit-scanner-trivy:work-test`. Removed: test containers and volumes.
