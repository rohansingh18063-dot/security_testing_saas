# Semgrep engine (module 01, AppSec)

Static code analysis for JS/TS and Python. It only reads the scanned code; it never runs it.

| File | Purpose |
|---|---|
| `Dockerfile` | Pinned semgrep image, non-root (65532). Entrypoint: `semgrep scan --config /rules --json --output /out/semgrep.json --metrics=off --disable-version-check /scan` |
| `src/adapter.ts` | `ScannerAdapter` (`moduleId: '01'`) that turns `semgrep.json` into `NormalizedFinding[]` |
| `src/adapter.test.ts` | Unit tests (node:test) against `samples/raw-output.json` |
| `samples/raw-output.json` | Hand-written sample of semgrep output (3 results) |

## Mounts at run time (set by `scripts/run-scanner.sh|ps1`)

- `/scan` target code, read-only
- `/rules` repo `rules/semgrep/`, read-only (rules are never fetched from the network)
- `/out` output dir, writable; semgrep writes `semgrep.json` there

## Mapping

| Semgrep | NormalizedFinding |
|---|---|
| `check_id` | `ruleId` |
| `path` (made relative to `ctx.targetRoot`; the container prefix `/scan` is also stripped) | `file` |
| `start.line` / `end.line` | `line` / `endLine` |
| `extra.severity` ERROR / WARNING / INFO | `high` / `medium` / `low` |
| `extra.metadata.cwe` (string or array; only the `CWE-n` id is kept) | `cwe[]` |
| `extra.metadata.confidence` | `confidence`: HIGH -> `likely`; MEDIUM/LOW -> `potential`; missing -> `likely` |
| `extra.message` | `description` |

Choices to know about:
- A static match is never `confirmed`.
- For CWE-798 (hardcoded credentials) the matched line is deliberately not copied into `evidence`, because it would contain the secret.
- Final severity is computed later by the severity engine; this is the scanner's own value.
