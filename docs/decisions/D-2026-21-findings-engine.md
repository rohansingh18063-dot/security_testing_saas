# D-2026-21: Findings engine (promotion, fingerprint, severity, lifecycle)

Status: Proposed - owner to confirm

```
Decision ID: D-2026-21
Date: 2026-12-01
Decision:
  1. Promotion happens when an audit finishes, through the audit finish hooks
     (apps/api/src/audits/finish-hooks, registry runAll inside the finish transaction). The
     findings promotion hook has order 10 and runs before checks and scores (order 20). Raw
     per-audit rows stay in audit_findings; durable, de-duplicated findings live in `findings`,
     `finding_occurrences` and `finding_events` (migration 0010).
  2. Fingerprint = SHA-256 of ['fp1', moduleId, ruleId, normalised file path, [ecosystem, name]
     lower-cased, occurrenceIndex]. Line numbers are NOT an input, so a finding survives edits that
     only move code. The occurrence index (position among rows of the same module, rule, file and
     package, ordered by line) keeps duplicates in one file apart. Uniqueness: (project_id,
     fingerprint).
  3. Severity rubric (RUBRIC_VERSION 1.0.0): base is the CVSS band when a valid score exists,
     otherwise the scanner severity. KEV or EPSS >= 0.5 raises one step (once). Reachability
     'unreachable' lowers one step; 'unknown' never changes severity. Confidence does not change
     severity (the score formula applies confidence factors).
  4. Signals that are not available offline (EPSS, KEV, reachability, and for module 05 missing
     CVSS) are passed as null and LISTED in severityBasis.unavailableSignals, so the UI and the
     report say what the severity did not take into account. No signal is guessed.
  5. Lifecycle: open, acknowledged, accepted_risk, false_positive, verified_resolved, reopened.
     canTransitionFinding in @audit/shared and the guard trigger in migration 0010 must agree.
     accepted_risk and false_positive need a non-blank justification stored as an event in the same
     transaction before the status change.
  6. verified_resolved is never set by a user. The API refuses it as a manual action. It is set by
     the system only with evidence: a `verified` event with payload {auditId, scanner,
     scannerVersion} written from a LATER, completed audit of the same project in which the
     finding's module finished with status 'completed' and the finding did not recur. A finding
     that comes back is reopened by the system (event `reopened`); an expired accepted risk is
     reopened too (event `acceptance_expired`), applied at the next promotion, not on read.
  7. Standards tags: OWASP Top 10 2021 via a CWE mapping (standardsForCwe); unmapped CWEs get no tag.
Options considered:
  - A. Promote on audit finish via hooks (chosen): one transaction, one place, idempotent reruns.
  - B. Promote on read: simpler writes, but slow lists and no stable history.
  - C. Fingerprint including line numbers: simple, but every edit would close and reopen findings.
  - D. Let users mark "resolved": rejected, breaks the "verified only with evidence" promise.
  - E. Raise severity by confidence: rejected, confidence is already a score factor.
Evidence (links to docs/spikes/reports):
  - docs/03 section 0.1, docs/14 Sprint 6, docs/integration/a1, a2, a3, a4, a5
  - packages/shared/src/severity.ts, fingerprint.ts, finding-lifecycle.ts; migration 0010
  - Nothing run yet: SQL, trigger behaviour and tests are unverified.
Decided by: (pending owner confirmation)
Consequences / docs to update:
  - Resolution relies on audit_modules.status = 'completed'. A completed module that skipped part of
    its scope (an ecosystem without a lockfile in module 05) can still resolve findings from the
    skipped part. Tighten when runners record per-scope coverage.
  - Reordering identical matches within one file can swap which finding keeps which fingerprint.
  - Scanner identity for the verified event falls back to 'unknown' if workers do not write it.
  - EPSS, KEV and reachability have no data source yet; severity comes from CVSS or the scanner.
Review date: 2027-01-15
```
