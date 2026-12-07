# D-2026-03: Fixtures policy

Status: Proposed - owner to confirm

```
Decision ID: D-2026-03
Date: 2026-11-30
Decision: Accuracy is measured on a fixture corpus of six small sample apps under fixtures/:
  three intentionally vulnerable apps (vuln-*) and three safe twins (safe-*). Rules:
  1. All secrets in fixtures are fake, made-up values that grant access to nothing.
  2. vuln-* apps are intentionally insecure and are never deployed or run in the product.
  3. Each fixture has a ground-truth.json validated by fixtures/ground-truth.schema.json
     (enforced in CI by the validate-fixtures job).
  4. Safe fixtures have issues: [] and a lookAlikes[] list; flagging a look-alike is a false
     positive.
  5. Issues with confirmed: false are excluded from recall until seen in a real scan.
  6. Matching rule: a finding matches a ground-truth issue when moduleId is equal, file is equal
     and |finding.line - issue.line| <= 3. Module 05 (dependencies) matches on file and package
     name instead of line.
  7. Production code never imports fixtures (enforced by the no-mock-data CI job).
Options considered:
  - Scanning public vulnerable apps (less control over ground truth, license and drift).
  - Only vulnerable apps with no safe twins (cannot measure false positives).
Evidence (links to docs/spikes/reports):
  - fixtures/README.md (matching rule, ground-truth format)
  - fixtures/ground-truth.schema.json
  - Doc 10 section 2 (accuracy measurement)
Decided by: (pending owner confirmation)
Consequences / docs to update:
  - Secret scanners may flag fake secrets in fixtures; repo-level secret scanning needs an
    allowlist limited to fixtures/.
  - Changing the matching rule changes every accuracy number; record a new decision first.
  - Dependency issues stay unconfirmed until lockfiles exist and a real scan sees them.
Review date: 2027-03-01 (after Sprint 9 accuracy testing begins; sooner if the corpus changes)
```
