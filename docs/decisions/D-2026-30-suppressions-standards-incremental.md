# D-2026-30: Suppressions, baseline, standards views and incremental scans

Status: Proposed - owner to confirm

```
Decision ID: D-2026-30
Date: 2026-12-01
Decision:
  1. Suppressions (migration 0019) have two scopes: finding (by fingerprint, expiry optional) and
     rule_in_path (rule id + path glob, expiry REQUIRED, at most 365 days). A reason is mandatory.
  2. Append-only by design: audit_app has no DELETE and may update only expires_at; a trigger lets
     expires_at move EARLIER only. "Revoke" sets expires_at to now. There is no "extend": create a new
     suppression. Status (active or expired) is computed at read time.
  3. The finish hook apply-suppressions (order 15, after promotion 10 and before checks and scores 20)
     marks matching open findings accepted through the normal findings action path, so every
     change keeps its audit trail. Revoking resets accepted_until so the next audit reopens them.
  4. Baseline: "accept all current open findings" goes through FindingsService.act one finding at a
     time (own transaction each, per-item audit rows) with one summary row; capped at 500 per call.
  5. Standards views (OWASP Top 10, API Top 10 and others) count only findings from modules that were
     implemented and completed, and always show coverage so "no findings" is not read as "covered".
  6. Snapshot diff uses per-file manifests (snapshot_manifests) written at ingest, never file contents.
  7. Incremental scans: only module 01 is a candidate (INCREMENTAL_MODULES), safe default is a full
     scan. A targeted scan merges fresh findings for changed files with previous findings for unchanged
     files and must be equivalent to a full scan on the fixtures before it is enabled.
Options considered:
  - A. Append-only suppressions with mandatory expiry for rules (chosen): auditable, cannot silently grow.
  - B. Editable suppressions with a delete button: simpler, loses history, easy to hide risk.
  - C. Inline code comments (nosemgrep style) only: not visible to the platform, not expiring.
  - D. No incremental scans: simplest, slow for large repos.
Open decisions from the reviewers (phase2/INTEGRATION-PLAN.md section 5; numbers are the plan's):
  4. BaselineDialog does not send expectedCount. Decide whether expectedCount becomes required and the
     web sends the previewed total.
  5. Confirm audit_app has UPDATE on findings.accepted_until in the live 0010 grants (suppression expiry
     and reopen depend on it).
  10. Incremental scans: the incremental-base endpoint is not built, so module 01 is always full;
     targets.sh assumptions (a shell in the image, .semgrepignore with explicit file arguments) are
     unverified. Keep INCREMENTAL_MODULES['01'] off if the real-run check fails.
  11. Policy values that are our defaults, not standards: the 365-day cap on rule-in-path suppressions,
     the OWASP API 2023 CWE map (needs specialist review) and STANDARD_COVERAGE.
Evidence (links to docs/spikes/reports):
  - apps/api/db/migrations/0019_suppressions_manifests.sql, apps/api/src/suppressions,
    packages/shared/src/{suppressions-api,standards-views,snapshot-diff,incremental}.ts,
    docs/phase2/incremental-scans.md, workers/audit-worker/src/incremental
  - UNVERIFIED: the baseline DISTINCT ON query and hook de-dupe (reviewer fixes, untested), manifest
    object deletion by the retention worker, full-versus-targeted equivalence.
Decided by: (pending owner confirmation)
Consequences / docs to update:
  - Retention sweep must delete the manifest object together with the snapshot object.
  - The web needs a "Hide this finding" action only if fingerprint is added to FindingDetailDto (not built).
Review date: 2027-01-15
```
