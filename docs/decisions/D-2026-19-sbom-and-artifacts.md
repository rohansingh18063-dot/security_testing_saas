# D-2026-19: SBOM generation, storage and download

Status: Proposed - owner to confirm

```
Decision ID: D-2026-19
Date: 2026-12-01
Decision:
  1. The SBOM is produced by Trivy in CycloneDX JSON (second `trivy fs --format cyclonedx` run in
     scan.sh, output /out/sbom.cdx.json). Only CycloneDX is offered; no SPDX in this sprint.
  2. The worker validates the file (size cap 50 MiB, JSON.parse, bomFormat === 'CycloneDX'),
     computes its sha256 and uploads it itself (it holds the S3 credentials) to the 'reports'
     bucket at tenants/<orgId>/audits/<auditId>/sbom.cdx.json. The upload happens BEFORE
     registration.
  3. The worker then registers the artifact with POST /v1/internal/audits/:id/artifacts
     { kind, sizeBytes, sha256, objectKey } using its worker token (scope 'audit', token audit id
     must equal :id, module '05' must be running). The row goes in audit_artifacts (append-only,
     RLS forced, unique per (audit, kind), size <= 50 MiB, sha256 32 bytes).
  4. The API does NOT trust the key from the worker. It recomputes the expected key from the
     token's org and the audit id (auditArtifactKey in apps/api/src/storage/artifact-keys.ts) and
     rejects with 400 'bad_object_key' unless the supplied key matches exactly. A compromised or
     buggy worker therefore cannot make the API later serve an arbitrary object, such as another
     tenant's file, to a user.
  5. Download is GET /v1/audits/:id/sbom behind SessionGuard and tenant RLS. The object key is read
     from audit_artifacts.object_key, never from user input. The response is streamed with
     Content-Type application/vnd.cyclonedx+json, Content-Disposition attachment,
     Cache-Control private no-store and X-Content-Type-Options nosniff. 404 when absent.
  6. The SBOM lists package names and versions (and licences). It contains no source code and no
     secret values, but it does describe the customer's dependency set, so it is tenant data and
     is never public.
Options considered:
  - A. Worker uploads, API registers and recomputes the key (chosen): the API needs no write path
    to S3 for this; the key is not attacker-influenced.
  - B. Send the SBOM body through the API (large payloads): simpler access control, but large
    bodies through the API and a second copy to handle. Rejected for size.
  - C. Pre-signed upload URLs from the API: stronger separation, more flow and expiry handling.
    Revisit if the worker is ever less trusted.
  - D. Trust the worker's key: rejected, see point 4.
  - E. Pre-signed download URLs to the browser: leaks a bearer URL; streaming through the API keeps
    one auth check per download.
Evidence (links to docs/spikes/reports):
  - docs/07 API, docs/14 Sprint 5, D-2026-10 (snapshot storage), D-2026-16
  - Nothing run yet. Trivy's cyclonedx format name and output shape are unverified.
Decided by: (pending owner confirmation)
Consequences / docs to update:
  - If the upload succeeds but registration fails, an orphan object remains in the bucket; a
    cleanup job is not built.
  - Re-running registration is idempotent (ON CONFLICT DO NOTHING).
  - Retention of SBOM objects follows audit retention (not yet defined).
  - SPDX export is a possible later addition.
Review date: 2027-01-15
```
