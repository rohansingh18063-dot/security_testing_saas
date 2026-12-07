# Phase A, task A1 (accuracy harness) progress

- Added `wilson.ts` (Wilson 95% interval, null when N = 0), `rows.ts` (rows per module x language x split, N for precision = TP+FP and recall = TP+FN, never summed across modules), `floors.ts` (check mode), `combine.ts` and CLIs `combine-cli.ts`, `check-floors-cli.ts` in `tools/accuracy-harness/src`.
- Removed the mixed "overall" row from metrics, gates and the report. `cli.ts` gained `--module <id>` (drops other modules' issues so unscanned modules do not show as misses) and writes `counts` into its JSON.
- Ground truth now accepts optional `split` (dev|holdout) per fixture and per issue, and optional per-issue `language`. Missing split is treated as dev and shown as "dev (default)".
- Scripts: `accuracy-secrets|deps|appsec` (.sh/.ps1) pass `--module` and honour `ACCURACY_REPORT_DIR`; new `accuracy-all.sh` / `accuracy-all.ps1` write `docs/accuracy/generated/accuracy-all.{json,md}` and keep per-module reports in `.accuracy-out/reports`.
- Needed from A4 (schema owner): top-level optional `split` enum [dev, holdout]; per-issue optional `split` and `language` (string); `language` enum is too narrow if other languages are added; `additionalProperties:false` means these fields fail schema validation until added.
- Git Bash on Windows mangles docker `-v` paths (creates junk dirs like `fixtures/vuln-x;C`), so `accuracy-all.sh` sets MSYS_NO_PATHCONV; I removed 6 empty junk dirs it created earlier. Use the `.ps1` twins on Windows.
- Results and floors: see the end of this file (filled after the measured run).

## Measured run (scripts/accuracy-all.ps1, 2026-12-07, real runs; table in docs/accuracy/generated/accuracy-all.md)

- Harness tests: 84 pass (8 files; 21 are new: wilson 7, floors 5, combine 4, rows 5; the count also includes suites re-collected through test-helper imports).
- 06 gitleaks 8.21.2: precision 1.00 [0.70, 1.00] N=9, recall 1.00 [0.70, 1.00] N=9 (dev by default, no split field).
- 05 trivy 0.58.1 (DB 2026-12-01): precision 1.00 [0.70, 1.00] N=9, recall 1.00 [0.70, 1.00] N=9 (dev by default).
- 01 semgrep 1.95.0: total precision 0.72 [0.60, 0.82] N=61, recall 0.43 [0.34, 0.53] N=102. Holdout only: precision 1.00 [0.72, 1.00] N=10, recall 0.38 [0.22, 0.57] N=26. The ground truth was being extended by other work during the run, so this is a moving corpus.
- floors.json: 06 and 05 at 0.95/0.95, 01 at 0.67 precision / 0.38 recall (measured minus 0.05), all other modules null. Check mode verified to exit 1 on a forced drop.
- scripts/accuracy-infra.* (another owner) is not wired into accuracy-all: it scores through its own score.mjs, not the harness report.json.
