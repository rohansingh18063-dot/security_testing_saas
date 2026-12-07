# D-2026-20: Licence classification

Status: Proposed - owner to confirm

```
Decision ID: D-2026-20
Date: 2026-12-01
Decision:
  1. Licences come from the lockfile ecosystem metadata via Trivy (--scanners license). They are
     classified by classifyLicense() in @audit/shared into: permissive, weak_copyleft,
     strong_copyleft, network_copyleft, public_domain, proprietary_or_unknown.
  2. SPDX expressions are handled: OR picks the most permissive option (the user may choose),
     AND picks the most restrictive (all apply), WITH (exceptions) is classified by the base
     licence. Examples: 'MIT OR GPL-3.0-only' -> permissive; 'MIT AND GPL-3.0-only' ->
     strong_copyleft.
  3. Mapping: MIT, Apache-2.0, BSD-2/3-Clause, ISC permissive; MPL-2.0 and LGPL-* weak copyleft;
     GPL-* strong copyleft; AGPL-* network copyleft; CC0 and Unlicense public domain; empty,
     NOASSERTION or unrecognised ids -> proprietary_or_unknown.
  4. The licence view is INFORMATIONAL. The 'licenses' check never fails; it reports counts. The
     page states that it is a summary and not legal advice. Copyleft is not called a problem: it
     depends on how the software is distributed and used.
  5. Unknown licences are counted and shown, not hidden or assumed permissive.
  6. Comparison and parsing never throw; unparseable input falls to unknown.
Options considered:
  - A. Small built-in table plus expression handling (chosen): deterministic, testable, no
    dependency.
  - B. A third-party SPDX parser library: more complete, adds a dependency; consider if the table
    proves too small.
  - C. A policy engine with allow/deny lists per organisation: valuable, out of Phase 1 scope.
  - D. Fail the check on copyleft: rejected, would be a legal claim we cannot make.
Evidence (links to docs/spikes/reports):
  - docs/03 Module 05, docs/14 Sprint 5, packages/shared/src/deps.ts and deps.test.ts
  - Nothing run yet. The licence ids Trivy emits (SPDX vs free text) are unverified.
Decided by: (pending owner confirmation)
Consequences / docs to update:
  - Free-text licence names (not SPDX) will land in 'unknown' until aliases are added.
  - Licence data exists only for packages from lockfiles Trivy can read; it may be empty for
    some ecosystems.
  - The legal review (docs/13 section 1) should cover the wording before real customers.
Review date: 2027-01-15
```
