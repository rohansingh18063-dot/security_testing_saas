# a3-api-findings-engine: integration notes

Owner files: `apps/api/src/findings/` (findings-engine.module.ts, findings-promotion.hook.ts, promotion.service.ts, findings.controller.ts, findings.service.ts, findings.mapper.ts, findings-csv.ts, findings-engine.types.ts, and four spec files). The old empty `findings.module.ts` skeleton is untouched.

## app.module
- Import `FindingsEngineModule` from `./findings/findings-engine.module`.
- `FinishHooksModule` (global) must also be imported, otherwise the hook cannot inject `AuditFinishHooksRegistry`.
- The audit finish logic must call `registry.runAll(ctx)` inside the finish transaction. Promotion (order 10) must run before checks and scores (order 20).

## Shared (must exist, imported by name from `@audit/shared`)
`computeSeverity`, `fingerprintFinding`, `standardsForCwe`, `canTransitionFinding`, `FINDING_ACTIONS`, `FindingStatus`, `FindingListQuerySchema`, `FindingActionRequestSchema`, `BulkAcknowledgeRequestSchema`, `FindingSummaryDto`, `FindingDetailDto`, `FindingEventDto`, `FindingListResponse`, plus the existing `containsLikelySecret`. Re-export the contract-3 files from `packages/shared/src/index.ts`.

## DB (owner db-findings, migration 0010) must provide
`findings`, `finding_occurrences`, `finding_events` as in contract 3. This code relies on:
- `findings` unique `(project_id, fingerprint)` and `finding_occurrences` unique `(finding_id, audit_id)` (used by ON CONFLICT).
- audit_app can UPDATE `findings` columns: status, reopen_count, accepted_until, updated_at, title, description, severity, severity_basis, confidence, standards, cwe, installed_version, fixed_version, file_path, line, last_seen_audit_id, last_detected_at. It also needs SELECT/INSERT on `finding_events` and `finding_occurrences`, and `FOR UPDATE` on `findings` (needs UPDATE privilege).
- The guard trigger must allow: verified_resolved -> reopened (system, event type `reopened`); accepted_risk -> reopened (event `acceptance_expired`); open/acknowledged/reopened -> verified_resolved (event `verified` inserted BEFORE the update); manual actions with their event inserted BEFORE the update. It must raise with SQLSTATE P0001 (default for RAISE EXCEPTION), which the API maps to 409.
- Event types written: `detected`, `reopened`, `acceptance_expired`, `verified` (payload `{auditId, scanner, scannerVersion}`), `acknowledged`, `risk_accepted`, `marked_false_positive`.
- The unnest-based INSERT sets `status = 'open'` for new rows; `accepted_until` is cleared (set NULL) on reopen/resolve.

## Env vars, npm deps, main.ts, CI
None. `zod` and `pg` are already API dependencies.

## Endpoints (all behind SessionGuard, under /v1)
GET findings, GET findings/export.csv (declared before findings/:id), GET findings/:id (UUID checked), POST findings/:id/actions/:action, POST findings/bulk-acknowledge. The global CsrfGuard applies to the POSTs. Bulk response is `{ acknowledged: number; skipped: number }` (type `BulkAcknowledgeResponse` in findings-engine.types.ts; the web part may copy it, or move it to shared).
Error codes: 400 missing justification / bad expiresAt / unknown action, 404 not visible, 409 illegal transition.

## Behaviour other parts must know
- Resolution relies on `audit_modules.status = 'completed'` only. A completed module that skipped part of its scope (for example an ecosystem without a lockfile in module 05) can still resolve findings from the skipped part. Tighten later if module runners record per-scope coverage.
- Scanner identity for the `verified` event comes from the module's `audit_findings` in the same audit; with zero findings it falls back to `audit_modules.result_summary->>'scanner'` and `'scannerVersion'`. Whether workers write those keys is not verified; the value may be `unknown` (the audit id is always recorded).
- EPSS, KEV and reachability are passed to `computeSeverity` as null (no data source yet).
- Fingerprints use an occurrence index (position among rows of the same module, rule, file and package, ordered by line). Reordering of identical matches within a file can swap which finding keeps which fingerprint; this is inherent to excluding line numbers.
- Accepted-risk expiry is applied during promotion of the project's next audit, not on read. A list call can show `accepted_risk` with a past `acceptedUntil` until then.
- Bulk acknowledge writes one `audit_log` row (`finding.bulk_acknowledge`, count only). Single actions write `finding.<action>` with from/to and no justification text.
