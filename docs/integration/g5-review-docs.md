# g5-review-docs (workstream G, review and acceptance documents)

Files: docs/security-review-phase1.md, docs/external-review-brief.md, docs/phase1-acceptance.md, docs/accuracy/phase1-accuracy-report-template.md. Documents only; nothing was run.

## Integrators must do
- Nothing in code, env, packages, CI or shared files.
- Optional, in docs/HANDOFF.md: add links to the four files above under the Phase 1 acceptance section.
- Before the owner relies on docs/phase1-acceptance.md, correct these rows against what actually exists after integration:
  - B2, B3: confirm the MFA and session files (apps/api/src/auth/mfa/*, migrations 0013 and 0014 exist).
  - B12: confirm workers/audit-worker/src/runners/infra.ts exists; confirm whether module 13 has accuracy ground truth and an accuracy script (the template treats it as "not gated" if not).
  - C: add any CI jobs the integrators add (for example reports, MFA, findings).
- If MFA, reports or retention file paths differ from those cited in docs/security-review-phase1.md sections 7, 10 and 11, update the paths there.

## Assumptions another part must know
- The acceptance doc states that no axe or browser accessibility test exists (row A10) and that no property-based test library is present (row A6). If another workstream adds either, update those rows.
- The accuracy template reads gate values from tools/accuracy-harness/src/gates.ts (precision 0.8, safe-fixture rate 0.05, no recall gate). If the gates change, update the template.
- The external brief refers to the worker, ingest, report URL, MFA and session secrets by purpose, not env names, except `REPORT_URL_SECRET`.
