# SOC 2 readiness tooling

**Status in one sentence:** this tooling helps us collect and date evidence and list gaps. The product is not SOC 2 compliant,
certified or attested, and nothing we publish may say so. Only an independent auditor can issue a SOC 2 report (docs/05 section 4.8: "no claim
of certification until audited").

## What was built (Phase 7d, staged)

| Piece | Where | What it does |
|---|---|---|
| Control catalogue (21 controls) | `packages/shared/src/compliance.ts` | Our own control ids (for example `AC-01`) mapped to Trust Services Criteria numbers, with the product evidence that helps and how old evidence may be before it counts as stale. Versioned (`COMPLIANCE_CATALOGUE_VERSION`). |
| Evidence records | table `compliance_evidence` (migration 0034) | A record says: which control, what kind, who owns it, when it was collected, when it expires, and WHERE the artifact is kept. Append-only: a correction is a new record that names the one it replaces. |
| Gap assessment generator | `apps/api/src/compliance/gap-assessment.ts` | Pure function. Gives each control one of three states: `evidence_current`, `evidence_stale`, `no_evidence`. Counts only, no score, no percentage. |
| Saved assessments | table `compliance_assessments` | A dated, append-only copy of a generated assessment, so history cannot be rewritten. |
| Staff API | `/v1/staff/compliance/*` (staff token with role `compliance`) | Add and list evidence, generate an assessment now, save one, list saved ones. |

## Wording rules

1. Allowed: "SOC 2 readiness", "controls with evidence on file", "gap list".
2. Not allowed anywhere (site, sales, questionnaires, UI): "SOC 2 compliant", "SOC 2 certified", "audited", "passes SOC 2".
3. "Evidence current" means a record exists and is recent. It does not mean the control works. The generator's output carries the disclaimer text `COMPLIANCE_DISCLAIMER`.
4. A control with no evidence is a gap, never a pass.

## How to record evidence

Evidence is a pointer, not a copy. Never paste a credential, customer data or the artifact itself into a record; the API refuses text that looks like a credential, but that is a safety net, not a scanner.

Example request (all values fake):

```
POST /v1/staff/compliance/evidence        header: x-staff-token: <your token>
{
  "controlId": "BR-02",
  "kind": "restore_test",
  "title": "Quarterly restore test, Q1",
  "owner": "operations lead",
  "collectedAt": "2027-01-15T10:00:00Z",
  "validUntil": "2028-01-15T00:00:00Z",
  "locationRef": "internal-wiki://operations/restore-tests/2027-q1"
}
```

Each control accepts only some kinds (for example `BR-02` accepts only `restore_test`), so a vague "other" note cannot satisfy it.

## Evidence the product can produce itself

| Evidence | Source | Controls |
|---|---|---|
| Audit log export (CSV) | Settings, Audit log (existing) | AC-01, LM-01, CF-01 |
| Support access actions | `support_access_actions` table, and `support_access.*` rows in each customer's audit log | AC-05 |
| Public incident history | `/status` | IR-02 |
| Tenant-isolation test result | CI job `tenant-isolation` | AC-04 |
| Our own dependency and secret scans | Run the product on its own repository | SD-02, CM-02 |

Everything else (access reviews, restore tests, training, vendor reviews, policies, penetration test) needs a manual process. The catalogue says so per control (`productEvidence: null`).

## Path to an actual report (outside this tooling)

1. Pick an auditor and scope (security and confidentiality are the criteria named in docs/05; availability is optional).
2. Have the auditor review the catalogue mapping. The Trust Services Criteria numbers in the catalogue were written from memory and are marked for verification.
3. Type I looks at design at a point in time; Type II looks at operation over a period (commonly several months). Collect evidence continuously for the whole period.
4. Fix gaps, then engage the auditor. Publish a report only after the auditor issues it.

## Known limits

- The catalogue is a starting set of 21 controls, not the full criteria. Several criteria (for example change-management approvals per release, physical security, HR onboarding checks) need more entries.
- The gap assessment cannot tell whether a recorded artifact is any good. A person must review the artifact.
- Evidence rows are global (operator-side). They are not per customer and hold no customer data. Customer-facing compliance exports are a separate, later piece.
- Staff authentication is a shared-secret token per person (`STAFF_API_TOKENS`). It has no MFA of its own; keep the endpoints on a private network or behind the proxy allow-list.
