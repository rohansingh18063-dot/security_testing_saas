# f1-shared-reports-settings (workstream F, shared contracts)

Files: `packages/shared/src/reports.ts`, `settings-api.ts` and their tests. Browser-safe (no `node:` imports; SHA-256 is inline).

## Integrators must do
- `packages/shared/src/index.ts`: add `export * from './reports.js';` and `export * from './settings-api.js';`.
  - Checked for name clashes: none found in packages/shared/src at write time. Re-check `PlannedCheck` is NOT exported by reports.ts (it is not).
  - Names added by reports.ts beyond the contract: `REPORT_VERSION`, `MAX_REPORT_BYTES`, `ReportFormat`, `ReportFinding`, `ReportModuleStatus`, `BuildReportInput`, `RequiredSectionError`, `canonicalJson`, `sha256Hex`, `escapeHtml`, `ReportCreateRequest`.
  - Names added by settings-api.ts beyond the contract: `OrgPolicyDtoSchema`, `MemberDtoSchema`, `AuditLogQuerySchema`/`AuditLogQuery`, `DeleteSourceRequest`, `OrgPolicyUpdateRequest`.
- No env vars, npm dependencies, Nest modules, runners, CI jobs or IMPLEMENTED_MODULES changes for this part. (zod is already a dependency of @audit/shared.)

## Notes for other parts
- `buildReportManifest(input)` takes `limitations: REPORT_LIMITATIONS` from the caller; it throws `RequiredSectionError` if empty. API map it to a 500-class internal error (it is a programming error, never user input).
- `modulesNotAssessed` is derived: module status other than `completed`/`not_applicable`, plus `plan.willNotRun` entries. `not_applicable` stays a separate state.
- Input findings need `evidenceMasked`; module 06 evidence is forced to the fixed mask, other modules go through `scrubText`. Unknown finding properties are dropped.
- `manifestHashOf` hashes the whole manifest including `generatedAt`; store that hash in `reports.manifest_hash`. Same manifest object => same hash across html/json/csv, so build the manifest once and render the requested format.
- `renderReportJson` outputs key-sorted JSON. CSV is one table with `recordType` = `finding` | `module_not_assessed` | `limitation`, CRLF line endings.
- HTML carries a CSP meta (`default-src 'none'`), so serve downloads with `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff` as per the contract.
- `OrgPolicyDto.llmPolicy` reuses `LlmPolicySchema` from audit-plan.ts. `MemberDto.role` reuses `RoleSchema` ('owner' | 'member').
- `DeleteJobData` carries no object keys on purpose; the worker gets keys from the internal endpoint.
- Uncertainty: `z.string().datetime({ offset: true })` is used for audit-log `from`/`to`; assumes the repo's zod version supports it (zod 3.x does).
- Tests are written, not run. The SHA-256 test vector in reports.test.ts is the first thing to check if hashing looks wrong (round constants are derived with `Math.pow`, which is the common technique but unverified here).
