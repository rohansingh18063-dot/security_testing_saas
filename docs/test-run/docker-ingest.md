# Docker images for ingestion - test run report

## Commands and results
- docker info: engine up.
- docker build -f workers/ingest-sandbox/Dockerfile -t audit-ingest-sandbox:local . : PASS (after adding root .dockerignore).
- docker build -t audit-clamav:local workers/clamav : PASS (after tag fix).
- clamscan --help in image (ClamAV 1.4.7): all of --database --recursive --infected --no-summary --stdout --max-filesize --max-scansize exist.
- scripts/clamav-update-db.ps1: PASS; .cache/clamav-db has main.cvd v63, daily.cvd v28198, bytecode.cvd v339.
- run-ingest-sandbox.ps1 valid.zip (3 files): rc 0, manifest status accepted, contentHash 81e0e1ad..., 3 files extracted to tree/.
- run-ingest-sandbox.ps1 hostile.zip (../../evil.txt): rc 0, manifest rejected code path_traversal, nothing extracted, nothing written outside work dir.
- run-clamav.ps1 on extracted valid tree: av.json {"result":"clean"}.
- EICAR: infected -> av.json {"result":"infected", path eicar.com.txt, signature Eicar-Test-Signature} (see caveat).
- Hardening (one-off docker run with the script flags): both images run as uid 65532, root fs read-only (touch / and /app fail), no network (node connect -> ENETUNREACH, wget -> Network unreachable, only lo interface). Non-root user wrote /out on Windows bind mounts (manifest.json, av.json created).

## Fixes
1. workers/clamav/Dockerfile, scripts/clamav-update-db.ps1/.sh: tag clamav/clamav:1.4.1 does NOT exist. Replaced with 1.4.7 (verified on Docker Hub; 1.4 line, Alpine based; 1.5.5 also exists). Node tag node:20.18.1-alpine3.20 pulled fine. Digests still unpinned.
2. New /.dockerignore: without it COPY packages/shared copied host Windows node_modules over the container install and tsup was missing. Excludes node_modules, dist, .git, .cache, docs, apps, tests, fixtures, phase2, env files.
3. scripts/clamav-update-db.ps1: param -Db collided with the built-in -Debug alias (script would not parse); renamed to -DbDir (positional use unchanged).

## Caveats / needs owner
- Windows Defender real-time protection deletes the EICAR file the moment it is written on a host path, so run-clamav.ps1 on a host-written EICAR tree returned "error" (file vanished mid-scan; the wrapper correctly fails closed). The infected case was verified with the identical docker flags against a Docker named volume (audit-eicar-test, created inside the VM, removed afterwards), not through run-clamav.ps1. Any automated test using host-written EICAR will be flaky on this machine unless a Defender exclusion is added for the test dir (owner decision) or the test builds the file inside a volume.
- freshclam prints a harmless "Clamd was NOT notified" warning.
- Base image digests not pinned (TODO remains).
