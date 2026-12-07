# Phase 3-7 Docker part: BLOCKED (nothing run)

Date: 2026-12-02

## What happened
The Docker engine was not running when this part started, which contradicts the task premise.

- `docker ps` and `docker images` (Git Bash) failed: `failed to connect to the docker API at npipe:////./pipe/dockerDesktopLinuxEngine ... The system cannot find the file specified.`
- `docker version` (PowerShell) failed the same way.
- `docker context ls`: the `desktop-linux` context is active.
- No docker process was running. The `com.docker.service` Windows service was `Stopped`.
- `C:\Program Files\Docker\Docker\Docker Desktop.exe` exists.

## Why I stopped
Every deliverable needs the engine: image builds, tag checks, `--help` checks inside images, the sandbox escape harness, and the Semgrep rule tests. The Semgrep tests run in `audit-scanner-semgrep:local`.

I did not launch Docker Desktop myself. Starting it was not in the authorised actions. It would also start the owner's other containers (`synora-*`) and their auto-restart policies.

## Results
- Images built: none.
- Escape harness: not run.
- Semgrep rule tests: not run.
- Fixes: none.
- Counts: none.

## Needed from the owner
Start Docker Desktop, or say that I may start it. Then re-run this part.
