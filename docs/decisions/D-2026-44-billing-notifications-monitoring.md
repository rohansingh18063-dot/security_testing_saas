# D-2026-44: Billing, notifications and monitoring (Phase 7c)

Status: Proposed - owner to confirm

```
Decision ID: D-2026-44
Date: 2026-12-02
Decision:
  1. Billing is OFF by default (FEATURE_BILLING_ENABLED=false). When off, read routes answer 200 with `billingEnabled:false` (not 503), payment actions are refused and no Stripe call is made. Stripe Hosted Checkout and Portal only (card data stays out of scope). Migration 0033 seeds only plan `free` (placeholder numbers).
  2. Notifications: destinations (webhook, email) stored with secrets write-only; the webhook secret is shown once. Webhooks send ids and counts only. The default email adapter sends nothing and records `skipped / not_configured`; destinations are unverified (`verified_at` NULL).
  3. Monitoring (MONITORING_ENABLED=false) runs scheduled rescans of the latest stored snapshot only (interval based); the starter runs as the schedule creator with role `member`.
  4. All writes are owner-only (`@Roles('owner')`).
Options considered: Plans and prices (undecided). Email provider (undecided). Rescan syncing the GitHub branch first (needs a resolved sha). Auto-pause schedules of removed members (open).
Evidence (links to docs/spikes/reports): docs/phase37/notes/7c-billing-notify-monitor.md, 7e-web-enterprise.md; plan C29, section 4. Stripe endpoint and field names are unverified (TODO pin).
Decided by: not yet (owner to confirm; builder proposal written during the Phase 3-7 merge)
Consequences / docs to update: G6 (GA) items for billing apply before FEATURE_BILLING_ENABLED. Stripe becomes a sub-processor: DPA, privacy policy, sub-processor list, tax, currency (USD assumed), proration, refunds, dunning, auto-renewal wording. Billing web gaps: invoice download, cancel and tax-detail routes do not exist. Terms must say scheduled rescans are authorised by the schedule creator.
Open decisions:
  - Plans, prices, included amounts, hard vs soft cap.
  - Email provider and address-verification flow.
  - Pin the Stripe API version and re-check names.
  - Move NOTIFY_SECRET_KEY to the 7b tenant key or BYOK scheme.
  - Does AuditsService.create need a real session for the monitoring starter?
  - Confirm Node version for global fetch and AbortSignal.timeout (.nvmrc).
Review date: at the next gate review, and before any flag in this area is turned on in a real environment
```
