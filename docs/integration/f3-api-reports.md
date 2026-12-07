# f3-api-reports: integration notes

Owner: workstream F, part api-reports. Files: `apps/api/src/reports/*` (module, controller, service, report-gather, report-keys, report-link.service, report-types, 3 spec files).

## Shared (hard dependency, written by shared-reports)
`packages/shared/src/reports.ts` must be re-exported from `index.ts`. This part imports: `REPORT_LIMITATIONS`, `buildReportManifest`, `manifestHashOf`, `renderReportHtml/Json/Csv`, `ReportCreateRequestSchema`, types `ReportDto`, `ReportLinkResponse`, `ReportListResponse`, `ReportManifest`. Also uses existing `TERMINAL_AUDIT_STATUSES`, `getModuleInfo`, `isMaskedSnippet`, `scrubText`.
- UNVERIFIED: the input shape of `buildReportManifest(input)` was not specified. `ReportsService.buildManifest` passes an object with the ReportManifest fields (generatedAt, audit, plan, modules, scannerManifest, scores, coverage, findings, modulesNotAssessed, limitations, formulaVersion), cast with `as unknown as`. If the real input differs, edit only that method.
- Each finding passed is: id, auditId, moduleId, ruleId, title (scrubText), severity, confidence, filePath, line, evidenceMasked (only module 06 and only if `isMaskedSnippet`), cwe, detectedAt, `package: { ecosystem, name, installedVersion, fixedVersion } | null`. Align with `ReportFinding` if names differ.

## app.module.ts
Import `ReportsModule` from `./reports/reports.module` (already exists as a name; was an empty skeleton). Needs `ConfigModule` global (it is).

## Env (env.schema.ts + .env.example)
- `REPORT_URL_SECRET`: `z.string().min(32)`; must differ from SESSION_SECRET, INGEST_JOB_SECRET, WORKER_TOKEN_SECRET. Example fake: `change-me-report-url-secret-0123456789abcdef`.
- The service also re-checks length at use time and throws if missing.

## Database (migration 0012, owner db-reports-retention)
Used: `reports(id, org_id, audit_id, format, object_key, size_bytes, sha256, manifest_hash, created_by, created_at, expires_at)` SELECT/INSERT, `org_policies.report_retention_days` (falls back to 90 when no row), `audit_log`, `score_summaries` (0011; absent row => scores null), `snapshots.content_hash`, `audit_findings` package columns (0009).

## npm dependencies
None new (node:crypto, existing pg/Nest/S3 wrapper).

## Routes (global /v1 prefix; all behind SessionGuard)
POST /reports (global CsrfGuard applies), GET /reports, GET /reports/:id/preview, GET /reports/:id/link, GET /reports/:id/download?token=. No route-order conflicts (all under `reports`).

## Behaviour to know
- Report creation requires a terminal audit (409 otherwise); 404 when the audit is not visible; 413 above 50 MiB.
- Retention: `expires_at = now + org report_retention_days`; list hides expired; link/preview/download of an expired report return 410. The object itself is removed by the retention sweeper (owner api-settings-retention), not here.
- Link: token = `<exp>.<base64url HMAC-SHA256(REPORT_URL_SECRET, reportId|userId|exp)>`, TTL 300 s, bound to the requesting user. `url` in the response is relative to the API origin (`/v1/reports/:id/download?token=...`); the web part should call it via its API base.
- Download: session AND token; key read only from `reports.object_key`; headers attachment, content type per format, nosniff, `Cache-Control: private, no-store`, restrictive CSP.
- Preview regenerates the manifest from append-only audit data using `reports.created_at` as `generatedAt`, so it matches the stored manifest hash; it does not read the object.
- audit_log action `report.created` (resource_type `report`).

## Not needed
No worker runner/job, CI job, IMPLEMENTED_MODULES, main.ts or web menu changes for this part (web is owned by f-web parts).
