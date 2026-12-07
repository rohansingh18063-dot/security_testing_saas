# c3-worker-appsec (workstream C, AppSec runner)

Files: `workers/audit-worker/src/runners/appsec.ts`, `runners/appsec/language-scan.ts`, `runners/appsec.test.ts`; `workers/scanners/semgrep/Dockerfile` (added LABEL `org.audit.scanner.version="1.95.0"`, keep in sync with the FROM tag).

## Integrators must do

- **Runner registry** (`workers/audit-worker/src/runners/index.ts`): `import { appsecRunner } from './appsec.js';` and register it (moduleId `'01'`). `appsecRunner` is `createAppSecRunner()` with real deps.
- **Env (worker)** (`workers/audit-worker/src/config.ts`, optional): `SCANNER_IMAGE_SEMGREP` (`z.string().min(1).default('audit-scanner-semgrep:local')`), `RULES_DIR` (`z.string().min(1).default('./rules/semgrep')`). The runner already reads both straight from `process.env` with those defaults, so adding them to config.ts is only for validation/documentation. Add both to `.env.example` (`SCANNER_IMAGE_SEMGREP=audit-scanner-semgrep:local`, `RULES_DIR=./rules/semgrep`).
- **Deployment**: the worker host needs the semgrep image built (`scripts/build-scanner-images` must include `workers/scanners/semgrep`) and the `rules/semgrep` folder present at `RULES_DIR`. A missing image or rules folder gives a `tool` error with a clear message (module shows as error, never clean).
- **npm deps**: none new. Uses `@audit/scanners` (`semgrepAdapter`, already exported) and `@audit/shared`.
- **IMPLEMENTED_MODULES / modules.ts**: module `01` must be marked implemented (owned by the integrators).
- **CI**: add `appsec.test.ts` to the worker vitest run (picked up by the existing glob).

## Behaviour to know

- Order: applicability scan (no docker) -> image check -> rules dir check -> container -> parse -> post findings -> return `completed`.
- `not_applicable` (`reasonCode: no_supported_source_files`) when no `.js/.jsx/.mjs/.cjs/.ts/.tsx/.mts/.cts/.py` files (excluding `.d.ts`, `node_modules`, `.git`, symlinks; max 50k entries, depth 12). A truncated walk with zero hits does NOT yield `not_applicable`; the scan runs.
- Rules mounted read-only at `/rules` through `extraMounts`; scan uses the existing Dockerfile ENTRYPOINT (`--config /rules`, JSON to `/out/semgrep.json`, `--metrics=off`, no network).
- The adapter's `raw` (matched source lines, possibly secrets) is stripped before posting.
- Summary: `{ scanner, scannerVersion, ruleCount: null, findingsCount, languages, scanErrorCount, languageScanTruncated, durationMs }`. `ruleCount` is null because semgrep JSON has no rule count (not verified for other flags).
- Unverified: the `errors` field name in semgrep JSON (treated as optional); report file permissions on Linux hosts (same note as the secrets runner).
- Check id `appsec_static_rules` is derived by the API from module `01` status and findings; the runner does not emit checks.
