# /settings/compliance is intentionally not built

There is no customer-facing compliance page. The only API that serves compliance data
(`apps/api/src/compliance`, staged under `phase37/apps/api/src/compliance`) is authenticated
with a staff token (`x-staff-token`), not a customer session. Building a customer page on top
of it would either need a staff token in the browser (never acceptable) or a new customer
endpoint that does not exist.

It would also show operator-internal SOC 2 readiness data to customers and risks giving a
"compliant" impression. No page or document may say compliant, certified or attested.

Do not add a `page.tsx` here until a customer-scoped API exists and legal has reviewed the
wording. See `phase37/integration/7e-web-enterprise.md`, section "API gaps".

Do not copy this folder into the repo as a route: it contains only this note.
