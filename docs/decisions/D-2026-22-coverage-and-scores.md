# D-2026-22: Coverage model and scores

Status: Proposed - owner to confirm

```
Decision ID: D-2026-22
Date: 2026-12-01
Decision:
  1. Every module has a registry of PLANNED checks (MODULE_CHECKS in @audit/shared). When an audit
     finishes, the checks and scores hook (order 20) stores one check_results row per planned check
     with one of five outcomes: passed, failed, not_assessed, not_applicable, error. A module not in
     the registry gets one mandatory check named <moduleId>_module.
  2. Planned versus assessed is always visible: coverage = assessed mandatory checks / planned
     mandatory checks. A check that did not run is "not assessed", never "passed".
  3. Score formula version 1.0.0 (SCORE_FORMULA_VERSION). Severity weights and confidence factors
     are shared constants; the count per severity is capped at 10; the overall score is the
     criticality-weighted mean of displayed module scores; modules whose checks are all
     not_applicable are excluded from the overall score.
  4. Display threshold: a module score is shown only when its coverage is at least 80 percent. Below
     it the UI shows "Partial assessment" and no number.
  5. Overall cap: a skipped, errored or failed mandatory check caps the overall score
     (applyScoreConstraints) and marks the summary partial.
  6. Readiness wording never says "secure" or "ready for production". Values: not_ready (no score,
     a mandatory check failed, or a confirmed or likely critical finding), conditionally_ready
     (partial, coverage below 1, a confirmed or likely high finding, or score below 80),
     ready_assessed_scope (shown as "ready within the assessed scope"; the words "assessed scope"
     are always shown with it).
  7. check_results and score_summaries are append-only (SELECT and INSERT only for audit_app). Hook
     reruns use ON CONFLICT DO NOTHING and never overwrite. An audit with zero check_results gets no
     score summary; the scores endpoint answers 404 and the coverage endpoint answers partial.
Options considered:
  - A. Stored, append-only results with a formula version (chosen): a score can always be explained
    and reproduced for its version.
  - B. Compute scores on read: always current, but old audits would change when the formula does.
  - C. Show a score at any coverage: rejected, a number from 40 percent of the checks misleads.
  - D. Mutable summaries: rejected, history must not change silently.
Evidence (links to docs/spikes/reports):
  - docs/09 (scores and coverage), docs/10 section 5.5 (coverage invariants), docs/14 Sprint 7
  - packages/shared/src/checks.ts, scores.ts, coverage.ts; migration 0011; docs/integration/b1 to b5
  - Nothing run yet. The property tests (a skipped mandatory check always caps the score) use a
    seeded generator, not fast-check, and have not been executed.
Decided by: (pending owner confirmation)
Consequences / docs to update:
  - Choices Doc 09 left open (count cap 10, criticality-weighted mean, exclusion of all-not_applicable
    modules) are now fixed in 1.0.0; changing any of them needs version 1.1.0 and a note in the UI.
  - The 80 percent threshold, weights and criticality values are provisional (docs/13 section 8).
  - Overview trend counts findings reported per audit, not status-open findings.
  - The chart palette was not checked against the approved mockups or the dataviz validator.
Review date: 2027-01-15
```
