# /settings/compliance (readiness page)

Client component `ComplianceLive` calls the owner-session endpoints `GET /v1/compliance/controls`, `GET /v1/compliance/evidence`,
`POST /v1/compliance/evidence` and `GET /v1/compliance/report.csv|json` (permission `compliance.manage`, owners only).
The static catalogue from `@audit/shared` is a labelled FALLBACK only (while loading, on API error, on 403): every control is
shown as not assessed, never met. It never calls `/v1/staff/compliance/*`. It must not say compliant or certified; it states
that the product is NOT SOC 2 attested, and evidence records are labelled customer-attested.
