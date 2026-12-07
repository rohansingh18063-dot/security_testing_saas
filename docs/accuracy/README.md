# Accuracy baseline reports

Baseline reports produced by `tools/accuracy-harness` live here (Markdown, plus optional JSON).

- Name them `<date>-<scope>.md`, for example `2026-12-baseline-vuln-express-shop.md`.
- Each report records the fixtures, scanner versions, per-module precision and recall, missed issues, false positives and the gate result.
- Regenerate and diff after any rule, scanner or scanner-version change (docs/10 section 3). A drop in precision or recall beyond tolerance blocks release.
- Reports are generated, not hand-edited.

See `tools/accuracy-harness/README.md` for how to produce one.

## Secrets baseline (module 06)

`secrets-baseline.md` is produced by `scripts/accuracy-secrets.sh` (or `.ps1` on Windows). For each `vuln-*` and `safe-*` fixture it runs gitleaks in the sandbox (`scripts/run-scanner.*`, `--redact=100`), normalizes the result with `tools/accuracy-harness/src/run-normalize.ts`, then scores it with the harness CLI.

- The file does not exist until the first real run, and it contains no numbers before then. The first real numbers come from that first run; none are assumed here.
- Scope is the working tree only. ZIP uploads exclude `.git/`, so secrets in git history are not assessed ("not assessed", not "passed").
- `run-normalize.ts` refuses to write anything if a finding contains secret-looking text, and prints counts only. No secret value reaches the work files (`.accuracy-out/`) or the report.
- Module 06 gates are read from the harness, not set here: precision >= 0.8 and safe-fixture false-positive rate <= 5% (`tools/accuracy-harness/src/gates.ts`). Each fixture report also lists rows for other modules; they show misses because only module 06 is scanned.

## Dependencies baseline (module 05)

`dependencies-baseline.md` is produced by `scripts/accuracy-deps.sh` (or `.ps1`). For each `vuln-*` and `safe-*` fixture it runs the Trivy wrapper image through `scripts/run-trivy-scan.*` (no network, DB cache mounted read-only at `/db-ro`, 512m tmpfs, as the audit worker does), normalizes `/out/trivy.json` with `run-normalize.ts --scanner trivy`, then scores it with the harness CLI.

- It needs the image `audit-scanner-trivy:local` and a DB downloaded by `scripts/trivy-update-db.*`. The report header records the DB `UpdatedAt`; numbers are only comparable between runs with the same or a known DB date, because new advisories change results without any code change.
- The file does not exist until the first real run; no numbers are assumed here.
- Caveat: the fixture lockfiles are minimal, hand-written ones. The baseline measures matching of known-vulnerable pinned versions, not how real package managers resolve trees. A fixture with only a manifest is "not assessed" and yields no findings by design.
- Each fixture report also lists rows for other modules; they show misses because only module 05 is scanned.

## AppSec baseline (module 01)

`appsec-baseline.md` is produced by `scripts/accuracy-appsec.sh` (or `.ps1`). For each `vuln-*` and `safe-*` fixture it runs semgrep in the sandbox through `scripts/run-scanner.*` (our rules from `rules/semgrep` mounted read-only at `/rules`, no network), normalizes `/out/semgrep.json` with `run-normalize.ts --scanner semgrep`, then scores it with the harness CLI.

- The file does not exist until the first real run; no numbers are assumed here.
- Scope is static rule matching in JS/TS and Python. It does not prove exploitability. Code in other languages is not assessed.
- Module 01 gates come from the harness: precision >= 0.8 and safe-fixture false-positive rate <= 5%. Each fixture report also lists rows for other modules; they show misses because only module 01 is scanned.
- Run `scripts/test-semgrep-rules.*` first: it checks each rule against its own positive and negative test files. See `docs/rules-authoring.md`.
