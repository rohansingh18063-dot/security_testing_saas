# f1-sarif (SARIF 2.1.0 export)

Staged files (copy from `phase2/` to the same path):
- `packages/shared/src/sarif.ts`, `sarif.test.ts` (vitest)
- `apps/api/src/sarif/sarif.module.ts`, `sarif.controller.ts`, `sarif.service.ts`, `sarif.service.spec.ts` (jest, written not run)
- `apps/web/src/components/audit/SarifDownloadButton.tsx`
- `docs/github-action-gate.md` (docs only)

## Shared barrel (packages/shared/src/index.ts)
Add `export * from './sarif.js';`. Exports: `toSarif`, `sarifLevel`, `sarifRelativeUri`, constants `SARIF_VERSION`, `SARIF_SCHEMA_URL`, `SARIF_TOOL_NAME`, `SARIF_TOOL_VERSION`, types `SarifInput`, `SarifInputFinding`, `SarifLog`, `SarifRule`, `SarifResult`, `SarifLevel`. No name clash expected; check on merge. `toSarif` input has one optional addition to the contract: `truncated?: boolean`.

## Nest
`apps/api/src/app.module.ts`: import `SarifModule` from `./sarif/sarif.module` and add it to `imports`. It imports `DbModule` and `AuthModule` itself.

## Endpoint
`GET /v1/audits/:id/sarif` (SessionGuard, UUID-checked id, 404 for a foreign or missing audit). Headers: `application/sarif+json; charset=utf-8`, `Content-Disposition: attachment; filename="audit.sarif"`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`. The body is a JSON string. Findings come from `audit_findings` (all statuses, capped at 20000; run property `truncated` set when cut). `evidence_masked` is never selected. Route order: distinct segment, no ordering requirement.

## Other registrations
Env vars, npm dependencies, worker-token scopes, runner/queue registrations, main.ts, CI jobs, IMPLEMENTED_MODULES, MODULE_CHECKS: none.
Web: place `<SarifDownloadButton auditId={audit.id} />` on the audit page next to the other export actions. It uses `ApiError` from `@/lib/api-client`.

## Live files read and relied on
`apps/api/src/audits/audit-findings.{controller,service}.ts` and spec (pattern), `apps/api/src/findings/findings.controller.ts` (export headers), migrations `0002`, `0007`, `0008` (projects, audits, audit_findings columns), `apps/web/src/lib/findings-api.ts` and `api-client.ts` (download pattern), `packages/shared/src/mask.ts` (`scrubText`, `MASK_FIXED`).
