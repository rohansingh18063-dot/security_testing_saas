# c4: shared contract + API for AppSec (01) and Infrastructure (13) pages

Files: `packages/shared/src/security-modules-api.ts` (+ `.test.ts`), `apps/api/src/security-modules/*` (module, controller, service, mapper, 3 specs).

## Integrator steps
- **Shared re-export** in `packages/shared/src/index.ts`: `export * from './security-modules-api.js';`. Exports: `APPSEC_MODULE_ID`, `INFRA_MODULE_ID`, `APPSEC_CHECK_ID`, `INFRA_CHECK_ID`, `INFRA_RESOURCE_KINDS`, `InfraResourceKind`, `ModuleCheckDto`, `SecurityFindingGroupDto`, `SecurityModuleProjectDto`, `SecurityModuleResponse`, `SecurityModuleQuerySchema`, `SecurityModuleQuery`. No clash expected (all new names); grep once to confirm.
- **app.module.ts**: import `SecurityModulesModule` from `./security-modules/security-modules.module`.
- **Env vars / npm deps / main.ts / CI**: none.
- **Route order**: routes are `GET /v1/security/appsec` and `GET /v1/security/infrastructure`; no parameterised route under `security/` exists, so no conflict with `security/secrets` or `security/dependencies`.
- **IMPLEMENTED_MODULES**: add `01` and `13` once the runners (`appsecRunner`, `infraRunner`) are registered and the web pages are live.
- **Web hub**: link cards to `/security/appsec` and `/security/infrastructure`.

## Behaviour
- Derivation is identical to `/v1/security/secrets`: latest terminal audit per project that has an `audit_modules` row for the module; `completed` + 0 findings => `passed`; findings => `failed`; `error`/`not_applicable` keep their outcome and reason; anything else => `not_assessed` with a reason; no audit => `not_assessed` / `no_audit_yet`.
- One check per module: `appsec_static_rules` ("Static code rules"), `infra_misconfig` ("Infrastructure misconfiguration").
- AppSec groups: OWASP Top 10 2021 via `standardsForCwe` (exists in `standards.ts`). A finding is counted once, under its first mapped category, so group counts sum to the total. Unmapped CWE => raw `CWE-n (no OWASP Top 10 category mapped)` group (key `cwe-n`); no CWE => key `none`.
- Infra groups: from the file path only (Dockerfile, Docker Compose, Kubernetes, Terraform, CI, Other). Heuristic: any other `.yml/.yaml` is labelled Kubernetes; unverified against real trivy output, so a misfiled group is possible.
- Findings are read with the same column list as secrets and mapped via the shared `toFindingDtos` (evidence passed through `scrubText` for non-06 modules).

## Dependencies on other parts
- The mapper imports `FINDING_COLUMNS`, `FINDING_ORDER`, `toFindingDtos`, `summarize`, `sortFindings`, `NO_AUDIT_*` from `apps/api/src/security/security.mapper.ts` (read-only reuse; do not rename them).
- Findings must be written to `audit_findings` with `module_id` '01' / '13' by the workers; `cwe` array drives AppSec grouping.
