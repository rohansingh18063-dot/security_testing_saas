# D-2026-16: Scanner container framework

Status: Proposed - owner to confirm

```
Decision ID: D-2026-16
Date: 2026-11-30
Decision:
  1. The trusted host audit worker launches one short-lived container per scanner run through the
     docker CLI (workers/audit-worker/src/sandbox/container.ts: buildScannerArgs, runScannerContainer,
     getImageLabel, imageExists). Arguments are an array with shell:false; nothing is built by string
     concatenation. The flags mirror scripts/run-scanner.sh: --rm --network none --read-only
     --cap-drop ALL --security-opt no-new-privileges --pids-limit 256 --memory 1g --cpus 1
     --user 65532:65532 and --tmpfs /tmp:rw,noexec,nosuid,size=64m.
  2. The workspace (the extracted snapshot) is mounted read-only at /scan. Extra mounts are always
     read-only. The only writable mount is the output directory at /out. Scanned code is never
     executed; scanners read it as data.
  3. The output directory is created with mode 0o777 INSIDE the job directory, which is 0o700, so
     uid 65532 in the container can write while other host users cannot reach it. (On Docker
     Desktop for Windows, mode bits may behave differently; verify.)
  4. Scanner version comes from an image label, org.audit.scanner.version, read with
     `docker image inspect`, not from the scanner's own output. A missing image is a 'tool' error
     with reason "Scanner image not built"; an unreachable docker daemon is an 'infra' error (the
     only kind that is retried); a timeout is a 'timeout' error; an unexpected non-zero exit is a
     'tool' error. Scanner images use exit code 0 even when findings exist.
  5. Image references are tags for now. TODO: pin by digest (@sha256:...) in every scanner
     Dockerfile and in the env defaults after the first pull; record digests in the build script output.
  6. Images are built locally (scripts/build-scanner-images, planned name) and named by env
     (SCANNER_IMAGE_GITLEAKS, default audit-scanner-gitleaks:local). Nothing is pulled at run time
     by the worker.
  7. WARNING (repeated from the ingest decisions): the host worker needs access to the Docker
     daemon. Access to the docker socket is equivalent to root on the host. The audit worker must
     run on a dedicated machine or VM with no customer-facing services and no secrets beyond its
     own worker token, and the socket must not be mounted into any container. Rootless Docker or
     a daemonless runtime with a restricted API is the better long-term design.
Options considered:
  - A. Docker CLI per run from the host worker (chosen): simple, matches the ingest sandbox and
    scripts/run-scanner.*, per-run isolation, easy flags.
  - B. Run scanners in-process on the worker: rejected, scanner parsers would run with worker rights.
  - C. Long-lived scanner containers fed over a socket: faster, but state leaks between customers
    and the attack surface is larger. Rejected.
  - D. Kubernetes Jobs or gVisor/Firecracker: stronger isolation, much heavier. Revisit for
    multi-tenant production (Phase 2+).
  - E. Docker API client library instead of the CLI: avoids spawning a process but adds a
    dependency with socket access. Not now.
Evidence (links to docs/spikes/reports):
  - docs/04 architecture, docs/05 threat model, docs/14 Sprint 4
  - scripts/run-scanner.sh and .ps1, workers/scanners/*/Dockerfile, D-2026-08 (ingest sandbox)
  - Nothing run yet (docs/sprint-4-status.md). Flag behaviour on Docker Desktop for Windows,
    uid 65532 write access to the output directory, and image label reads are unverified.
Decided by: (pending owner confirmation)
Consequences / docs to update:
  - Each scanner module needs an image, a label, an adapter and a runner; Sprint 5+ reuse this.
  - 1 GB memory and 1 CPU per scan are provisional; a large repository may hit the limit and
    surface as a 'tool' error (out-of-memory exit 137), which should be reported clearly.
  - Digest pinning and image signing are open (docs/known-unknowns.md).
  - Concurrency is 1 module per audit, so one container per audit at a time.
Review date: 2027-01-15
```
