# 5c-web-live: Performance Center and live targets (web only)

Status: built, NOT run, NOT type-checked. Writes only under phase37/. Nothing here starts a scan; every action goes through the 5a/5b API,
which owns the gates. Rewritten after review so that every endpoint, DTO field and status name matches the STAGED controllers and shared types
(`apps/api/src/live-targets/live-targets.controller.ts`, `apps/api/src/live-results/live-results.controller.ts`,
`packages/shared/src/live-targets.ts`, `packages/shared/src/live-results.ts`).

## Files to copy (all new except one)
- apps/web/src/app/performance/page.tsx  OVERWRITES the Phase 1 placeholder.
- apps/web/src/app/live-targets/page.tsx
- apps/web/src/components/live/*  (GateBanners, MeasuredLabel, LighthousePanel, LoadPanel, ZapPanel, A11yLivePanel, EstimatesPanel, OptInPanel, KillSwitchPanel, TargetForm, TargetCard, CapsEditor, OwnershipInstructions, ActionHistory, AuditTargetPicker, tests)
- apps/web/src/lib/live/*  (types, api, gates, provenance, results, kill-switch, opt-in, caps-form, format, test-fixtures, tests)

The earlier HOLD on `performance/page.tsx` and `live-targets/page.tsx` (plan C9) is lifted by this rewrite, once the integration steps below are done.

## Shared barrel
`export * from './live-targets.js'; export * from './live-results.js';` in packages/shared/src/index.ts (both are in the plan's 1.4.1 list).
The web imports only types, plus runtime `LIVE_HARD_CAPS` (caps-form.ts). No duplicate DTOs remain in the web: `types.ts` re-exports the shared ones.
Shared names used: LiveSettingsDto, LiveTargetDto, LiveChallengeDto, LiveAuditEntryDto, LiveCaps, LiveRefusalReason, LiveStopReason, LiveRunKind,
OwnershipMethod, request types (CreateLiveTargetRequest, VerifyLiveTargetRequest, UpdateLiveCapsRequest, LiveOptInRequest, OrgKillSwitchRequest,
SetAuditTargetRequest), LiveResultsResponse, LiveRunResultDto, LiveEnvironment, LiveMeasurement, LiveEstimate, LivePage, LiveLoadResult, LiveTool,
LiveMetric, LiveResultStatus, plus AuditListResponse (existing).

## Final endpoint list (paths relative to /v1; this is everything the web calls)
Only `lib/live/api.ts` contains paths.

| Call | Method and path | Request | Answer | Notes |
|---|---|---|---|---|
| settings | GET `live/settings` | none | LiveSettingsDto | |
| opt-in | PUT `live/settings/opt-in` | LiveOptInRequest | 204 | owner; 503 `live_scan_disabled` while the platform flag is off |
| org stop/resume | PUT `live/settings/kill-switch` | OrgKillSwitchRequest `{active, reason?}` | `{ killedLeases }` | any member may stop; only an owner may resume; works while flag off |
| list sites | GET `live/targets` | none | LiveTargetDto[] (bare array, wrapped to `{targets}` in the client) | |
| add site | POST `live/targets` | CreateLiveTargetRequest `{baseUrl, projectId?}` | `{ target, challenge }` | owner; 503 while flag off |
| steps | GET `live/targets/:id/challenge` | none | LiveChallengeDto | |
| verify | POST `live/targets/:id/verify` | `{ method: 'dns_txt' \| 'well_known_file' }` | `{ verified, outcome }` | owner; 503 while flag off; client maps `outcome` to failureCode |
| revoke | POST `live/targets/:id/revoke` | none | 204 | owner |
| limits | PUT `live/targets/:id/caps` | `{ caps: {partial LiveCaps} }` | 204 | owner |
| history | GET `live/audit` | none | LiveAuditEntryDto[] (bare array, wrapped to `{entries}`) | |
| results | GET `live-results/audits/:auditId` | none | LiveResultsResponse `{ featureEnabled, auditId, runs[] }` | empty runs with featureEnabled:false while flag off |
| choose site for audit | PUT `live-results/audits/:auditId/target` | SetAuditTargetRequest `{ targetId }` | `{ ok: true }` | first choice stands (append-only, ON CONFLICT DO NOTHING) |
| audit picker | GET `audits?projectId=` | none | AuditListResponse | existing Phase 1 route, unchanged |

Removed from the earlier draft (never existed): `/live-targets/**`, `PUT/POST settings` returning settings, `POST /live-targets/kill-switch`,
`GET /live-targets/audit-log`, `GET /live-results?projectId=`, and the `{lighthouse, load, zap, accessibility, estimates}` shape.
All mutations send the session cookie + CSRF through apiFetch/ensureCsrf. No internal, worker or operator endpoint is used from the web.

## How results are mapped (5b `runs[]`, one LiveRunResultDto per tool run)
- tool `lighthouse` -> Lighthouse panel (measurements with basis 'measured', grouped by pagePath; load metrics excluded).
- tool `k6` -> Load panel from `run.load` (vusMax, durationSeconds, requestsTotal, requestsPerSecond, errorRate, p50/p95/p99, caps, abortedOnErrorRate).
- tool `zap_baseline` -> ZAP panel: run record only. See API gap 1.
- tool `playwright_axe` -> Accessibility panel from `run.pages` (axeViolations, axeNodesAffected, httpStatus, depth).
- `run.estimates` (basis 'estimate', method) -> separate "Estimates (modelled, not measured)" section. Never in a measured panel.
- Status names used: `completed`, `aborted_error_rate` (partial, labelled), `killed`, `failed`, `unavailable`. Anything else is treated as not run.

## Honesty rules enforced in code (lib/live/provenance.ts, tested)
- MEASURED label only for a run with status completed or aborted_error_rate AND host, environment (runner + toolVersion, shown as plain words with
  throttling and device) and a valid `measuredAt`. The label prints Site, Environment, Taken and Tool. A run without those is held back and counted in a notice.
- killed, failed, unavailable or unknown status: "Not measured" card with the status sentence and the reason code as plain text; no number is ever
  rendered from such a run, even if the payload holds some. "Not run is not the same as passed."
- A Lighthouse run whose environment says `simulate` but has numbers in `measurements` is not promoted.
- `measurements` items must have basis 'measured', `estimates` items basis 'estimate'; a stray item is dropped (and counted), never relabelled.
- A run with no measured numbers (for example only estimates) gets a RUN RECORD badge, not MEASURED.
- Missing numbers print "Not measured", never 0. Axe pages with `axeViolations: null` read "Not checked", never clean.
- Copy "Measured from the platform runner network, not your visitors." on Lighthouse, load and accessibility cards.
- No wording says secure, safe, passed or accessible except in negation. ZAP never says "no issues".
- Text only: page paths, hosts and reason codes render as React text (tested with an injected `<img>`).

## Gate behaviour (all in UI and tests; the API is the enforcer)
- Banners in API check order: unknown settings (treated as OFF), platform flag off, platform stop, org stop, not opted in, agreement not accepted,
  no verified site. Feature-off copy states that adding sites, ownership checks and opt-in are unavailable (the API answers 503), and that viewing,
  limits, revoke and the stop still work.
- With `featureEnabled` false or unknown: Add site, the two Check buttons and the opt-in button are disabled, each with an adjacent explanation.
- Agreement text rendered verbatim from `settings.ackText`; opt-in sends `ackVersion` + `ackConfirmed` in one request; disabling needs nothing.
- Kill switch needs confirmation: opening the panel sends nothing; submit is disabled until STOP (stop) or RESUME (resume) is typed; Enter cannot
  bypass it; resume is blocked in the UI while the platform-wide stop is on. After a stop the panel shows how many running scans were told to stop
  (`killedLeases`). Copy says any member may stop and only an owner may resume. Revoking a site has its own confirm step.
- Limits form refuses values above LIVE_HARD_CAPS instead of clamping.
- Audit trail action labels use the staged 5a action codes (`target_created`, `verification_attempt`, `verification_succeeded`, `target_revoked`,
  `caps_changed`, `opt_in_enabled`, `opt_in_disabled`, `g5_acknowledged`, `kill_switch_on`, `kill_switch_off`, `run_authorized`, `run_refused`,
  `run_heartbeat_stop`, `run_finished`); reason codes map through refusal, stop-reason and verification-outcome copy; unknown codes stay generic.
- Result reason codes: `live_refused_<LiveRefusalReason>` maps to the refusal copy; `no_live_target`, `live_token_missing`, `live_network_missing`,
  `image_missing`, `feature_disabled`, `lease_ended`, `guard_refused_at_ingest` have fixed sentences.
- `LiveStopReason` copy now includes `opt_in_withdrawn` (it was missing).

## API gaps found while aligning (for the integrator or the API owners; the web does not work around them)
1. ZAP findings are not in live-results. `LiveRunResultDto` has no `findingCounts` (the ingest accepts it but resultsForAudit does not return it) and
   no alerts. The ZAP panel therefore shows the run record and links to /findings; it cannot say "zero alerts". If wanted: return `findingCounts` in the DTO.
2. No endpoint returns the target already chosen for an audit (`live_audit_targets` is only read by the internal plan route). The picker cannot show
   the current choice; it says the first choice stands. Suggest adding `targetId` to LiveResultsResponse.
3. `PUT live-results/audits/:auditId/target` has a TODO for the owner/admin role guard. The UI text says "owners and admins only"; the API does not yet enforce it.
4. `setAuditTarget` answers `{ok:true}` even when an earlier choice exists (ON CONFLICT DO NOTHING). The UI says so, but a 409 would be clearer.
5. The earlier source-code "estimates" list (static module 07/08 checks) has no 5b endpoint and was dropped from this page. The page links to Findings.
   Estimates here are only the modelled numbers in `run.estimates`.
6. `LiveRunResultDto` has no page-level axe rule names (counts only), so the accessibility panel shows per-page counts, not rules.
7. Filter note (plan 1.4.4): the 503 body code `live_scan_disabled` must pass the exception filter, or the UI shows a generic error instead of the clear message.
8. Open from 5b: live runners report `not_assessed` / `live_token_missing` until the live token design (C26) exists, so real results will not appear before that.

## Env, deps, runners, queues, scopes, CI
None. No new env var, npm dependency, queue, worker or token scope. Uses existing @tanstack/react-query, next, react, vitest.
Flags are read only from LiveSettingsDto and LiveResultsResponse.featureEnabled, never from NEXT_PUBLIC env.

## Web menu links (hub files, not edited here)
- Sidebar: Performance Center (/performance) stays; add Live targets (/live-targets) under it with ModuleKey "performance" (no new theme key).
- middleware.ts protected-path list: add /live-targets if it enumerates paths.
- Audit wizard step 4 may link to /live-targets.

## Tests (written, not run)
- lib/live/live-lib.test.ts: run classification, simulated-throttling hold-back, basis filtering, newest-first split, environment text, metric grouping
  and formatting, axe totals, reason and action copy, kill-switch confirm, gate order, opt-in body, caps ceiling, formatting, partial status.
- components/live/live-components.test.tsx: MEASURED label content, held-back runs, killed runs show no numbers, estimates never labelled measured and
  never in measured panels, load partial and caps, ZAP wording, accessibility not-checked pages, text-only rendering, gate banners, kill form disabled states.
- Fixtures: lib/live/test-fixtures.ts (LiveRunResultDto builder).

## Open questions
1. Should the web trigger scans? Not built: no "Run scan" button, since the staged endpoints are management and results only.
2. Should audit-log action codes be a shared enum? They are free strings with a generic fallback.
3. Keep the audit picker on /performance, or move it to the audit wizard (plan step 4)?
