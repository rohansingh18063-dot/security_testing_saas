# Targeted semgrep scans (incremental, module 01 only)

`targets.sh` replaces the Dockerfile ENTRYPOINT (integrator step, see `phase2/integration/d5-worker-incremental.md`).

- Without `/targets/files.txt` it runs exactly the Phase 1 command on `/scan`.
- With it, only the listed files are scanned. The worker writes the list (`incremental/targeted-scan.ts`) into a
  directory mounted read-only at `/targets`. One relative path per line.
- Output stays `/out/semgrep.json`; extra `/out/targets-summary.txt` holds `requested=N scanned=M`.
- A bad list exits 2 (no report) and the runner treats that as a tool error, never as "no findings".

Limits: 5000 paths in the script, 2000 in the worker (larger changes run a full scan).
Unverified: `/bin/sh` in the pinned image and `.semgrepignore` handling for explicit files; the real-run
procedure in `phase2/docs/incremental-scans.md` checks both.
