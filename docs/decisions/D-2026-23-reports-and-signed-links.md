# D-2026-23: Reports and signed download links

Status: Proposed - owner to confirm

```
Decision ID: D-2026-23
Date: 2026-12-01
Decision:
  1. Formats: HTML, JSON and CSV, all rendered from ONE manifest object built once per request
     (buildReportManifest). The manifest hash is SHA-256 over the canonical (key-sorted) JSON of the
     whole manifest including generatedAt; it is stored in reports.manifest_hash (64 lowercase hex)
     and the same manifest gives the same hash in every format.
  2. Required sections invariant: a manifest cannot be built without the audit identity (project,
     snapshot content hash or ZIP hash, timestamp), the scanner manifest, "Modules not assessed" and
     "Limitations and assumptions". An empty limitations list throws RequiredSectionError, treated
     as a programming error (HTTP 500 class), never as user input.
  3. modulesNotAssessed is derived: module status other than completed or not_applicable, plus the
     plan's willNotRun entries. not_applicable stays a separate state.
  4. Escaping and masking: HTML escapes every value (escapeHtml) and carries a CSP meta
     (default-src 'none'); no scripts. CSV is one table with CRLF line endings. Module 06 evidence is
     always the fixed mask; other modules pass through scrubText. Unknown finding properties are
     dropped.
  5. Download links: GET /v1/reports/:id/link returns a token '<exp>.<base64url HMAC-SHA256
     (REPORT_URL_SECRET, reportId|userId|exp)>' valid for 5 minutes (300 s) and bound to the
     requesting user. The download endpoint needs the session AND the token. The object key is read
     only from reports.object_key, never from the request.
  6. Download headers: Content-Disposition attachment, content type per format, X-Content-Type-Options
     nosniff, Cache-Control private no-store, restrictive CSP.
  7. Preview regenerates the manifest from append-only data with generatedAt = reports.created_at, so
     it matches the stored hash; it does not read the stored object.
  8. Reports expire (expires_at = now + report_retention_days, default 90). Expired reports are
     hidden from the list and answer 410. REPORT_URL_SECRET must be at least 32 characters and differ
     from the session, ingest and worker secrets.
Options considered:
  - A. Stored object plus short signed link bound to user and session (chosen): a leaked link is
    useless after 5 minutes and to other users.
  - B. Public pre-signed S3 URLs: simpler, but not user-bound and bypass the audit trail.
  - C. Stream through the API without a token: simplest, but a plain GET is easier to trigger by
    cross-site navigation.
Evidence (links to docs/spikes/reports):
  - docs/03, docs/05 (report handling), docs/14 Sprint 11, docs/integration/f1, f3, f5, f7
  - packages/shared/src/reports.ts, apps/api/src/reports
  - Nothing run yet. The inline SHA-256 in shared is the first thing to check against a test vector.
Decided by: (pending owner confirmation)
Consequences / docs to update:
  - Rotating REPORT_URL_SECRET invalidates open links only; reports stay valid.
  - The input shape of buildReportManifest is cast in ReportsService.buildManifest; align on first run.
  - The report object is removed by the retention sweeper, which is not scheduled yet (D-2026-24).
Review date: 2027-01-15
```
