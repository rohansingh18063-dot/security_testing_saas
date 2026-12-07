# 7c Billing, notifications, continuous monitoring: integration note

BUILD ONLY: nothing here was compiled, run or applied. Every file is under `phase37/` and mirrors the repo layout.
Paths below are relative to the repo root once copied. No new npm dependency.

## 1. Staged files (all new, none overwrite live files)
- `apps/api/db/migrations/0033_billing_notifications_monitoring.sql`
- `packages/shared/src/{billing,notifications,monitoring}.ts`
- `apps/api/src/billing/**`, `apps/api/src/notifications/**`, `apps/api/src/monitoring/**` (code + `*.spec.ts`, written not run)

## 2. Shared barrel (`packages/shared/src/index.ts`), add
```ts
export * from './billing.js';
export * from './notifications.js';
export * from './monitoring.js';
```
Possible name collisions with other builders (live shared has none today): `SeverityCounts`, `PlanDto`, `periodFor`, `roundDiv`, `InvoiceLine`, `UsageMeter`, `MONITORING_QUEUE`. Rename at merge if another stream exports the same name.

## 3. Nest wiring
- `apps/api/src/app.module.ts` imports: `BillingModule`, `NotificationsModule`, `MonitoringModule`.
- `apps/api/src/audits/audits.module.ts`: add `exports: [AuditsService]` (today it exports nothing; `MonitoringModule` needs it). Verify `ConfigModule` is global (`MonitoringQueueService` injects `ConfigService<Env, true>` like `QueueService`).
- `FinishHooksModule` is already `@Global`; both new hooks register themselves in `onModuleInit`: `billing-usage` (order 40), `notifications` (order 50).
- Billing hard cap: in `AuditsService.create`, inside the tenant transaction right after `computePlan`, call `await this.plans.assertAuditRunAllowed(client, user.orgId)` (inject `PlanService`, import `BillingModule` in `AuditsModule`; check there is no import cycle with `MonitoringModule`). It throws 402 `quota_exceeded` for hard-capped plans, and is a no-op while `FEATURE_BILLING_ENABLED` is off.
- LLM metering (owner 3a): after each NON-cached gateway call, on a tenant client:
  `await usage.record(client, { orgId, projectId, meter: 'llm_cost_micros', quantity: result.usage.costMicros /* integer */, sourceId: llmCallRowId })`. `UsageService` is exported by `BillingModule`. The id of the `llm_calls` row is the idempotency key, so a retried record cannot double count. This note makes no assumption about `llm_calls` columns.

## 4. Environment (all read with `process.env` at call time; adding them to `env.schema.ts` is optional validation)
| name | rule | fake example | default |
|---|---|---|---|
| `FEATURE_BILLING_ENABLED` | exactly `true` enables; anything else off | `false` | `false` |
| `STRIPE_SECRET_KEY` | optional group with the next two; all three or Stripe is "not configured" | `sk_test_FAKE_NOT_A_REAL_KEY` | unset |
| `STRIPE_WEBHOOK_SECRET` | see above | `whsec_FAKE_FAKE_FAKE` | unset |
| `APP_BASE_URL` | https origin, no trailing slash; used for return URLs and audit links in payloads | `https://app.example.test` | unset |
| `NOTIFY_SECRET_KEY` | 32 random bytes, base64 (AES-256-GCM master for webhook signing secrets; HKDF label `audit-saas/notifications/webhook-secret/v1`). Without it webhook destinations cannot be created (404 `notifications_not_configured`); email destinations still can | `REPLACE_WITH_32_RANDOM_BYTES_BASE64` | unset |
| `NOTIFICATIONS_DISPATCHER_ENABLED` | `false` stops the delivery loop on that replica | `true` | `true` |
| `MONITORING_ENABLED` | exactly `true` enables scheduler and rescan worker | `false` | `false` |
`.env.example`: add the seven names with fake/blank values and one comment line each. `FEATURE_AI_ENABLED`, `FEATURE_MODE_B_ENABLED`, `FEATURE_REMEDIATION_WRITE_ENABLED`, `FEATURE_LIVE_SCAN_ENABLED` belong to other builders.

## 5. Queues, workers, token scopes, runners
- Queue `monitoring-rescan` (constant `MONITORING_QUEUE` in shared). Produced by `MonitoringSchedulerService`, consumed by `MonitoringRescanProcessor` INSIDE the API process (it must call `AuditsService`), only when `MONITORING_ENABLED=true`. `attempts: 1` on purpose (no duplicate audits). No separate worker package, no worker token, no new scope, no runner registration, no `workers/**` change.
- No internal (`/v1/internal/*`) endpoint is added.
- Background loops use SECURITY DEFINER functions (`monitoring_claim_due`, `notification_claim_due`, `billing_resolve_org`, `billing_claim_webhook_event`) through `DbService.withoutTenant`. `db.service.ts` documents `withoutTenant` as "only for auth_* functions": widen that comment.

## 6. main.ts
Register BEFORE `app.useBodyParser('json', ...)`, next to the GitHub line (signature covers the raw bytes):
```ts
app.use('/v1/webhooks/billing', express.raw({ type: '*/*', limit: '1mb' }));
```

## 7. Routes (all under `/v1`, session + global CSRF unless noted; all route paths are static, no ordering conflicts)
- Billing: `GET billing/plans|subscription|usage` (members, work while billing is off and say `billingEnabled:false`); `GET billing/invoices`, `POST billing/checkout`, `POST billing/portal` (owner, `BillingEnabledGuard`: 404 `feature_disabled` when off); `POST webhooks/billing` (public, `@SkipCsrf`, HMAC only; 404 when off).
- Notifications: `GET|POST notifications/destinations`, `PATCH|DELETE notifications/destinations/:id`, `POST notifications/destinations/:id/test|rotate-secret`, `GET notifications/deliveries` (writes owner only).
- Monitoring: `GET monitoring`, `POST monitoring/schedules`, `PATCH|DELETE monitoring/schedules/:id`, `POST monitoring/schedules/:id/pause|resume` (writes owner only).
- Reverse proxy: only `/v1/webhooks/billing` is public from the outside; no change to the `/v1/internal/*` block.
- Exception filter: 402 `quota_exceeded`, 404 `feature_disabled` / `billing_not_configured` / `notifications_not_configured`, 429 `rate_limited` carry a `code`; confirm the global filter passes 4xx bodies through (it does for 4xx today, only 5xx are genericised).

## 8. Gate and flag behaviour (also enforced by the guard code and the written specs)
- `FEATURE_BILLING_ENABLED=false`: provider-touching routes and the webhook 404; quotas are NOT enforced (nobody is capped by a plan that is not sold); metering still stores counts so history exists on day one. UI must say "billing is not switched on", not hide the page.
- `MONITORING_ENABLED=false`: schedules can be stored/paused, the scheduler claims nothing, no consumer starts; the overview returns `enabled:false` and the UI must say "nothing runs yet". Plan limits (schedule count, min interval, runs/month) apply either way.
- Outbound webhooks are always available once `NOTIFY_SECRET_KEY` exists; they carry ids, counts, severities and rule ids only. No AI text exists in this stream, so nothing here can change a finding.
- None of 7c touches customer code, GitHub write scope, live targets or LLMs, so G4/G5 gates are not involved.

## 9. Behaviour worth knowing at review
- Usage: one `audit_run` event per audit that finishes `completed`/`completed_partial` (failed/cancelled are not billed); `monitoring_run` is informational only; `llm_cost_micros` from the gateway. Unique `(org_id, meter, source_id)` + `ON CONFLICT DO NOTHING`; rollup is recomputed with SUM, never incremented.
- Money: integer cents/micros, BigInt rounding half away from zero, once per line. No tax computed (provider owns it). Usage summary is labelled an ESTIMATE; invoices are a read-only mirror filled only from verified provider webhooks.
- Webhook processing: claim the provider event id and write in ONE tenant transaction (a failure rolls the claim back so the retry is processed).
- Notification events: written inside the audit-finish transaction (outbox), delivered later by a polling dispatcher with a 2-minute lease. Retry: 1 min, 5 min, 30 min, 2 h, 6 h (6 attempts, +-10% jitter); 4xx (other than 408/429) and blocked targets are permanent; 25 consecutive failed attempts switch a destination off with a visible reason.
- `regression.detected` / `finding.critical_new` need a baseline (previous completed audit of the same project) and ignore findings whose module did not complete in the baseline (newly assessed is not newly introduced) and accepted/false-positive findings. First audit: only `audit.finished`, `newFindings: null` (unknown, never zero). Uses the same `finding_occurrences` + `verified` event semantics as `audit-compare.service.ts`.
- SSRF: https only, port 443 only, no credentials, no internal names, every resolved address must be public (any private answer rejects), checked at save AND at every delivery, then the connection goes to the vetted IP with SNI/certificate for the real hostname; redirects never followed; response bodies read up to 64 KB and discarded.
- Monitoring: rescans the LATEST STORED snapshot with the schedule's profile (`quick|standard|deep`). It does NOT pull new commits from GitHub, so its main value today is catching newly published advisories; say so in the UI. No back-fill of missed slots; resume recomputes from now.

## 10. Migration 0033 notes
- Tables: `plans` (global, SELECT only, only `free` seeded; paid prices are an owner decision), `org_subscriptions`, `usage_events` (append-only), `usage_rollups`, `invoices`, `billing_webhook_events` (no app grant; deny policy; function-only), `notification_destinations`, `notification_events` (append-only), `notification_deliveries` (only state columns updatable), `monitoring_schedules`, `monitoring_runs`.
- All RLS ENABLE+FORCE with USING+WITH CHECK on `app.current_org_id` where the table has an org; `plans` and `billing_webhook_events` have no org and get an explicit read-only / deny policy instead.
- Verify on first apply (not checked, written from the 0019 pattern): `projects(id, org_id)` and `audits` exist as referenced; `audit_migrator` owns the SECURITY DEFINER functions so `migrator_all` policies apply inside them; `GRANT EXECUTE ... TO audit_app` works under the real role setup.
- Retention (suggest, decide with owner): `notification_events/deliveries` and `usage_events` are not covered by the 0015 retention sweep.

## 11. CI
- Run the new Jest specs (`apps/api`): billing (6 spec files), notifications (11), monitoring (5). None was run.
- Add to the DB integration suite: cross-tenant isolation for each new table (org B sees 0 rows, cannot INSERT with org A id), `usage_events` UPDATE/DELETE denied, `notification_deliveries` non-state column UPDATE denied, `plans` write denied, the four SECURITY DEFINER functions callable by `audit_app` and returning ids only.
- Add an integration test for `SafeHttpsWebhookClient` against a local TLS server (the success path is not unit tested; see TODO(pin on first install) in the class comment).

## 12. Web (nobody owns it in this brief; API contract above is ready)
Needed pages, each starting with a "What is this page?" box, light pastel theme, text only, honest empty states: `/settings/billing` (plan, usage ESTIMATE, invoices, "billing not switched on" state), `/settings/notifications` (destinations, signing secret shown once with a copy warning, delivery log, "email is not sent yet" while the adapter is unconfigured), `/monitoring` (schedules, pause/resume, history including skipped runs with reasons). Menu links to add in Sidebar: Billing, Notifications, Monitoring. `APP_BASE_URL`-based return URLs assume `/settings/billing`; audit links assume `/audits/:id` (exists).

## 13. Legally / commercially sensitive
- Payments: only Stripe-hosted Checkout/Portal URLs are used, so card data never touches this system (keep it that way to stay at the lightest PCI scope). Stripe becomes a sub-processor: DPA, privacy-policy and sub-processor-list update.
- Invoices/tax/currency (USD assumed in the code), proration policy, refunds, dunning (`past_due` keeps its plan), auto-renewal wording: owner/legal decisions; none is decided here.
- Webhooks send org/project/audit ids and counts to customer-controlled URLs; email sends personal data (address). Document in the privacy policy; email must stay unsent until addresses are verified.
- Monitoring performs repeated scans of the customer's own uploaded code only; confirm the terms say scheduled re-scans are authorised by the schedule's creator.
- Usage and delivery logs are customer-related records: set a retention period.

## 14. Open questions
1. Plans, prices, included amounts, hard vs soft cap per plan (only `free` is seeded; its numbers 20 runs / 1 schedule / daily / 31 runs are placeholders).
2. Email provider and the address-verification flow (destinations are stored with `verified_at = NULL`; the default adapter sends nothing and the delivery is recorded `skipped / not_configured`).
3. Stripe: pin API version and re-check endpoint/field names (`TODO(pin on first install)` in `stripe.provider.ts` and `provider-event.mapper.ts`).
4. Move `NOTIFY_SECRET_KEY` to the 7b tenant key / BYOK scheme when it lands (column is opaque bytea, no schema change).
5. Should a monitoring rescan first sync the GitHub branch (`GithubSyncService.enqueueResolved`)? Needs a resolved sha.
6. A removed org member's schedules: pause automatically? (`created_by` has no FK on purpose; the starter runs as that user with role `member`; verify `AuditsService.create` does not need a real session.)
7. 7a roles: all writes are `@Roles('owner')` against today's `owner|member`; revisit when 7a adds roles.
8. Global Node `fetch` and `AbortSignal.timeout` are used by `FetchProviderHttpClient`: confirm the pinned Node version (`.nvmrc`).
