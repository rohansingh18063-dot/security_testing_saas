# Phase 3-7 end-to-end on the real stack: BLOCKED (nothing run)

Date: 2026-12-02

## What happened
The Docker engine is not running, which contradicts the task premise ("engine running").

- `docker ps` (Git Bash) and `docker version` (PowerShell): `failed to connect to the docker API at npipe:////./pipe/dockerDesktopLinuxEngine ... The system cannot find the file specified.`
- Windows service `com.docker.service` is `Stopped`; no Docker Desktop process is running (only `wslservice`).
- Nothing listens on 55432, 56379, 59000, 4000 or 3000, so audit-postgres-1, audit-redis-1, audit-s3-rustfs and clamd are all down.
- Earlier part reports (phase37-database.md, phase37-llm-ai-t2.md) say Docker Desktop was started by those parts. It has since stopped again (reboot or Desktop exit).

## Why I stopped
Every step (migrations, API, workers, web, all 8 check groups, the Phase 1/2 smoke re-runs) needs Postgres and Redis from compose project `audit`. The only other Postgres/Redis on this host are the owner's own on 5432/6379, which are off limits. Starting Docker Desktop is not in my authorised actions: it also brings up the owner's `synora-*` containers through their restart policies. The phase37-docker part stopped for the same reason.

## Results
- Scripts written: none (an e2e script that was never run would be a guess; the fakes and checks should be developed against the live stack).
- Fixes: none. Counts: none. scripts/e2e-smoke.mjs and e2e-smoke-phase2.mjs not re-run.

## Needed from the owner
Start Docker Desktop (or say that I may start it, accepting that synora-* restart), then re-run this part.
