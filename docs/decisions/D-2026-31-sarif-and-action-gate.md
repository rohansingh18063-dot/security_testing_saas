# D-2026-31: SARIF export and the CI gate (Action not built)

Status: Proposed - owner to confirm

```
Decision ID: D-2026-31
Date: 2026-12-01
Decision:
  1. SARIF 2.1.0 export is built: GET /v1/audits/:id/sarif (session auth, tenant-scoped, 404 for a foreign
     audit). Headers: application/sarif+json, Content-Disposition attachment, X-Content-Type-Options
     nosniff, Cache-Control no-store.
  2. Hostile repo text never alters SARIF structure: the log is built as objects and serialised with
     JSON.stringify, never by string concatenation. Evidence and raw scanner output are NOT included
     (they can hold credentials); secrets findings carry no value. Paths are made relative.
  3. The GitHub Action / CLI gate is NOT built. Whether shipping a downloadable client that can fail a
     customer's build changes our position under the EU Cyber Resilience Act is open (docs/13 section 1
     Q7). Scoping note: docs/phase2/github-action-gate.md.
  4. Intended gate design for later: thin client with a new API token type (read and trigger scope),
     default report-only, fail only on NEW findings at or above a severity versus the baseline, the five
     outcome states stay distinct, "no issues found in assessed scope" wording, no secrets on fork PRs.
Options considered:
  - A. SARIF download now, Action later after counsel (chosen): value without distribution risk.
  - B. Build the Action now: faster adoption, but possible CRA manufacturer obligations unresolved.
  - C. No SARIF: loses GitHub code scanning interop.
Open decisions from the reviewers (phase2/INTEGRATION-PLAN.md section 5; numbers are the plan's):
  12. SARIF_SCHEMA_URL (SchemaStore versus OASIS URL) needs a human check.
  Also open: token type and scopes (own security review), rate limits and per-org concurrency for
  CI-triggered audits, a support-period commitment if the CRA answer requires one, and a
  security-severity SARIF property (not built).
Evidence (links to docs/spikes/reports):
  - packages/shared/src/sarif.ts, apps/api/src/sarif, apps/web/src/components/audit/SarifDownloadButton.tsx,
    docs/phase2/github-action-gate.md, docs/13 section 1 Q7
  - UNVERIFIED: acceptance by GitHub code scanning (never uploaded), the schema URL, behaviour for very
    large audits.
Decided by: (pending owner confirmation)
Consequences / docs to update:
  - Do not start the Action until counsel answers Q7; then write its token-scope security review.
Review date: 2027-01-15
```
