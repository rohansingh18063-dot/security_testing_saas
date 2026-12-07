# D-2026-45: Compliance evidence, public pages and support access (Phase 7d, 7e)

Status: Proposed - owner to confirm

```
Decision ID: D-2026-45
Date: 2026-12-02
Decision:
  1. Five GLOBAL operator tables (migration 0034) hold compliance evidence, gaps, status and incidents, with RLS `USING (true)` (documented exception: they hold no tenant data). They are reached only by staff-token routes; there is NO customer compliance API, so `/settings/compliance` is not merged (C11).
  2. No page or document may say compliant, certified or attested for SOC 2 or any law. Criteria numbers in the catalogue are from memory; the auditor owns the mapping.
  3. Support access is customer-granted, scoped, time-limited (1 to 168 hours, as the shared schema says) and every staff action is logged and visible to the customer; the grant `reason` is stored for the customer and not returned to staff. Staff identity is a token label with no MFA.
  4. Public pages (status, methodology, accuracy link) are served from the same web app and API in this build.
Options considered: `USING (true)` vs SECURITY DEFINER functions only (the 0016 pattern; stricter). Staff token vs staff SSO from 7a. Status page on the same app vs separate hosting.
Evidence (links to docs/spikes/reports): docs/phase37/notes/7d-compliance-public.md, 7e-web-enterprise.md; docs/soc2-readiness.md, docs/operational-readiness-checklist.md; plan C11. Support tables have no cascade from organizations, so deleting an org with support history is refused.
Decided by: not yet (owner to confirm; builder proposal written during the Phase 3-7 merge)
Consequences / docs to update: Retention owner must know that org deletion is blocked by support history. The customer support-access page works against the wrong API until adapted. Update docs/05 and the privacy and sub-processor pages. Status page should live apart from the app to survive an outage.
Open decisions:
  - Accept `USING (true)` on the five global tables or switch to definer functions?
  - Is a staff token enough for the design-partner phase, or must staff use SSO with MFA?
  - Who builds the customer support-access UI?
  - Public pages and the nonce CSP: keep dynamic or split the root layout?
  - Accuracy report hosting and who updates NEXT_PUBLIC_ACCURACY_REPORT_URL.
  - Status page hosting and who may post; incident notification duties and methodology wording (lawyer, owner).
  - Support-access consent wording (SUPPORT_SCOPE_INFO).
Review date: at the next gate review, and before any flag in this area is turned on in a real environment
```
