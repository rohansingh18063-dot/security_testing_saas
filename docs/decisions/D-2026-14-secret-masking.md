# D-2026-14: No secret value is ever stored, logged, transmitted or shown

Status: Proposed - owner to confirm

```
Decision ID: D-2026-14
Date: 2026-11-30
Decision:
  1. A secret value found in a customer's code never enters this system. Four independent layers
     enforce it. Any one of them is meant to be enough; together a bypass needs four separate faults.
     Layer (a) Scanner redaction. gitleaks runs with --redact (bare flag = 100% per the Dockerfile comment, unverified;
       workers/scanners/gitleaks/Dockerfile passes it. The Sprint 4 plan calls this --redact=100).
       The report file therefore holds the fixed redaction marker, not the value. The worker never
       sees a value. The gitleaks adapter (workers/scanners/src) additionally DROPS the fields
       Secret, Match, Line text and any 'raw' key before anything else reads the record, and builds
       evidence from the rule id only.
     Layer (b) Shared validator. packages/shared (mask.ts, findings-api.ts):
       FindingsIngestRequestSchema, for module '06', rejects any finding whose evidence is not
       masked === true, whose snippet fails isMaskedSnippet, that carries 'raw', or whose title or
       description passes containsLikelySecret. Error messages never echo the offending value.
       The API internal endpoint (POST /v1/internal/audits/:id/findings) runs this schema.
     Layer (c) Database. audit_findings has CHECK constraint audit_findings_secret_masked
       (apps/api/db/migrations/0008_audit_findings.sql): for module_id '06' evidence_masked must
       match ^[A-Za-z0-9_-]{0,4}\*{12}$ and title and description must not contain a run of 20 or
       more characters of [A-Za-z0-9+/=_-]. The table is append-only for audit_app (SELECT, INSERT).
     Layer (d) Read side. The API mapper (apps/api/src/security) re-checks every evidence_masked
       with isMaskedSnippet and replaces any violator with MASK_FIXED (logging a counter only). The
       web UI (apps/web/src/components/security) re-checks again and renders only values that pass
       isMaskedSnippet; everything else renders as the fixed mask.
  2. The mask is FIXED LENGTH: MASK_FIXED is 12 asterisks whatever the secret's length. The only
     visible part is an optional prefix of at most 4 characters from SECRET_RULE_PREFIXES, chosen
     by RULE ID (aws-access-token -> AKIA, github-pat -> ghp_, and so on). The prefix is a public
     format marker of the rule, never a slice of the value.
  3. Why not derive the mask from the value (first/last N characters, or masked with true length):
     any value-derived part leaks information. Leading characters shorten a brute-force search, the
     length reveals the key type or entropy, and trailing characters help match a leaked list. A
     rule-derived prefix leaks nothing the rule name does not already say.
  4. Why --redact means the worker never sees secrets: gitleaks applies redaction inside its own
     process before writing the report, in a container with no network and a read-only workspace.
     The only artefact that leaves the container is /out/gitleaks.json, already redacted. The host
     worker reads only that file. (Assumption to verify on first run: that no field in the JSON of
     the pinned gitleaks version carries the unredacted value. The adapter drops the known fields
     regardless, and a first-run test greps the report for the fixtures' fake secrets.)
  5. What a leak would need: (a) gitleaks must emit an unredacted value, AND (a2) the adapter must
     keep a field it is meant to drop or the mapping must copy it into title or snippet, AND (b)
     the shared schema must accept it, meaning the value must look like the fixed mask or pass
     containsLikelySecret as clean, AND (c) the database CHECK must accept it, AND (d) the API
     mapper and the web UI must both render something that is not the mask. Because the mask
     check is an allow-list (an exact pattern) and not a deny-list, a value would have to be
     disguised as 0 to 4 safe characters plus 12 asterisks to get through, which cannot carry a
     secret. Free text fields (title, description) are the weaker point: they are guarded by a
     heuristic deny-list (containsLikelySecret, and a coarse 20-character SQL regex). A short or
     unusual secret in a title is the realistic residual risk; titles are built from rule names,
     not from file content, so that path should be unreachable by construction.
Options considered:
  - A. Four-layer defence with fixed mask (chosen).
  - B. Store the secret encrypted so users can reveal it: rejected. We would become a secret store,
    with the breach impact that implies, and the product does not need the value.
  - C. Store a hash of the secret for deduplication or rotation tracking: rejected for Phase 1. A
    hash of a low-entropy secret can be brute-forced; revisit only with a keyed hash and owner sign-off.
  - D. Value-derived partial mask (first 4 and last 4): rejected, see decision point 3.
  - E. Mask in the UI only: rejected. The value would already be stored and transmitted.
Evidence (links to docs/spikes/reports):
  - docs/03 Module 06 (Secrets), docs/05 threat model, docs/06 schema, docs/14 Sprint 4
  - packages/shared/src/mask.ts, findings-api.ts; workers/scanners/gitleaks/Dockerfile;
    apps/api/db/migrations/0008_audit_findings.sql
  - Nothing run yet (docs/sprint-4-status.md). gitleaks flag behaviour is from memory, unchecked.
Decided by: (pending owner confirmation)
Consequences / docs to update:
  - Users cannot see the secret in the product; they open the file and line and rotate the secret.
  - Redaction removes the ability to deduplicate by value. Findings dedupe only by rule, file and
    line, so a moved secret appears as a new finding.
  - Rotating the gitleaks version requires re-checking the report schema for new value-bearing fields.
  - Any new module that can see secret-like values (for example appsec) must reuse mask.ts and add
    its own CHECK constraint; the module-06 constraint does not cover other module ids.
  - Error logs and exceptions in the worker must not include report contents; the runner logs counts only.
Review date: 2027-01-15
```
