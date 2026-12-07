# D-2026-10: Snapshots and object storage layout

Status: Proposed - owner to confirm

```
Decision ID: D-2026-10
Date: 2026-11-30
Decision:
  1. Every accepted upload produces exactly one snapshot: the validated, extracted tree packed as a
     tar.gz and stored in S3 bucket 'workspaces' at tenants/{orgId}/snapshots/{snapshotKeyUuid}.tar.gz.
     The snapshots table (one row per upload, upload_id unique) records content_hash, file_count,
     total_bytes and object_key. projects.last_snapshot_id points at the latest.
  2. All keys start with tenants/{orgId}/. Raw uploads live in bucket 'uploads'
     (tenants/{orgId}/uploads/{uploadId}.zip); snapshots in 'workspaces'. The orgId prefix comes
     from the signed job token and the DB row, never from a client value. snapshotKeyUuid is random,
     so a key cannot be guessed from an upload or project id.
  3. content_hash is the sha256 over the sorted 'path\0sha256' list of the extracted files. It
     identifies the content, independent of zip packaging, timestamps and entry order: the same
     source uploaded twice gives the same hash. It is for reports (docs/14 Sprint 11: "ZIP hash")
     and for detecting an unchanged re-upload.
  4. The tar is built by the trusted worker from the validated tree only (never from the zip):
     regular files and directories only, normalised owner and mode, no links.
  5. Deletion is Sprint 11 (retention and "Delete source now"): it removes the snapshot object and
     the upload object under the tenant prefix and records an audit row. Until then objects are kept.
  6. The raw upload zip is kept for now (to allow re-validation after a validator fix). Revisit when
     retention is built: keeping untrusted bytes longer than needed is a risk.
Options considered:
  - A. tar.gz per accepted upload (chosen): one object, simple to ship to a scanner container as a
    single read-only mount, easy to delete, hash stays separate from the archive format.
  - B. Store the tree as many small objects: faster partial reads, but thousands of S3 calls per
    upload and harder deletion. Rejected.
  - C. Keep only the original zip and re-extract per audit: rejected; every audit would re-run the
    untrusted parse, and later stages should only see validated content.
  - D. Content-addressed storage shared across tenants (dedupe by hash): rejected; cross-tenant
    sharing breaks the tenant-prefix isolation rule and leaks that another tenant has the same code.
  - E. A bucket per tenant: rejected; operationally heavy; prefix plus IAM policy is enough for now.
Evidence (links to docs/spikes/reports):
  - docs/06 (schema), docs/04 (zone 2), docs/14 Sprints 2, 4 and 11
  - apps/api/db/migrations/0006_projects_uploads.sql, workers/ingest-worker/src/pack.ts
  - Nothing run yet (docs/sprint-2-status.md). tar determinism is not verified.
Decided by: (pending owner confirmation)
Consequences / docs to update:
  - Scanners do not read the snapshot until Sprint 4; Sprint 3 and 4 must define how a scanner
    container receives it (download and extract by the trusted worker, then read-only mount).
  - Storage cost grows with every upload until Sprint 11. Watch disk and bucket size.
  - No per-tenant S3 credentials or bucket policy yet: isolation of objects relies on the API and
    worker building keys correctly. A test that no code path accepts a client-supplied key is wanted.
  - Account deletion must remove the whole tenants/{orgId}/ prefix.
Review date: 2027-01-15
```
