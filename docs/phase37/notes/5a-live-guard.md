# Integration note: 5a-live-guard (Phase 5, live-scan safety layer, gate G5)

Everything is staged under `phase37/`. Build only; nothing was run. Feature is **disabled by default** (`FEATURE_LIVE_SCAN_ENABLED=false`).

## Files to copy into the live repo (same relative path without `phase37/`)
- `apps/api/src/live-targets/**` (25 files incl. specs and `test-support.ts`)
- `apps/api/db/migrations/0027_live_targets.sql`
- `packages/shared/src/live-targets.ts`
- `docs/live-gate-G5.md`

## Shared barrel (`packages/shared/src/index.ts`)
Add `export * from './live-targets';`. Exported names to check for clashes with other builders: `LiveCaps`, `LiveRunKind`, `LiveTargetStatus`, `LiveRefusalReason`, `LIVE_HARD_CAPS`, `LIVE_KIND_CAPS`, `LIVE_ABUSE_LIMITS`, `G5_ACK_VERSION`, `G5_ACK_TEXT`, `LIVE_*`, `*Schema`, `*Dto`. If 5b also defines `LiveRunKind`, 5b should import mine (it is the lease contract).

## Nest modules
`app.module.ts`: import `LiveTargetsModule` (from `./live-targets/live-targets.module`). It imports `DbModule` and `AuthModule` only. It exports `LiveGuardService`, `KillSwitchService`, `LiveTargetsRepo` for the 5b live-worker module.

## worker-auth edits (hub file `apps/api/src/worker-auth/worker-token.ts`)
Scope `'live'` is added by the single consolidated edit in `integration/WORKER-SCOPE-EDIT.md` (do not apply separately). Without it the specs and `live-internal.controller.ts` do not compile (`@WorkerScope('live')`). No new payload field: org-bound only.

## Error filter (hub file `apps/api/src/common/http-exception.filter.ts`)
Let the 503 code `live_scan_disabled` (const `LIVE_SCAN_DISABLED_CODE` in `live-scan-enabled.guard.ts`) pass with its body, next to `github_not_configured`; otherwise the web app only sees a generic 503.

## Env (`apps/api/src/config/env.schema.ts`, `.env.example`)
| Name | Rule | Fake example | Default |
|---|---|---|---|
| `FEATURE_LIVE_SCAN_ENABLED` | optional; code treats ONLY the exact string `true` as on. Schema: `z.enum(['true','false']).default('false')` | `false` | `false` |
| `LIVE_SCAN_GLOBAL_KILL` | optional string; anything except empty/`false` means platform-wide STOP (fail-closed polarity, needs restart) | `false` | unset |
| `LIVE_OPERATOR_TOKEN` | optional, min 32 chars. Unset: `POST /v1/internal/live-operator/global-kill` answers 404 | `fake-operator-token-0123456789abcdef0123` | unset |
| `LIVE_DNS_SERVERS` | optional comma list of public resolver IPs for the verifier (avoids split-horizon internal answers) | `1.1.1.1,8.8.8.8` | unset (system resolver) |

`WORKER_TOKEN_SECRET` is reused (no new secret).

## npm deps
None. Uses `node:crypto`, `node:dns/promises`, `node:http(s)`, `node:url`, `pg`, `zod` and `@nestjs/*` already in the repo. TODO(pin on first install): verify `Resolver`, http `lookup` option and `servername` behaviour on the pinned Node version in `.nvmrc`.

## Migration 0027 (mine only)
Creates `live_org_settings`, `live_gate_acks`, `live_targets`, `live_verification_attempts`, `live_run_leases`, `live_audit`, `live_global_kill`, `live_kill_events` (all RLS ENABLE+FORCE, USING+WITH CHECK on `app.current_org_id`, audit trails append-only, column-level UPDATE grants, `migrator_all` policy). Two SECURITY DEFINER functions owned by `audit_migrator`: `live_set_global_kill(bool,text,text)` and `live_kill_leases(uuid,text)`, EXECUTE granted to `audit_app` only. Review point: `live_kill_leases(NULL, ...)` kills all orgs and is callable by `audit_app`; only `KillSwitchService.setGlobalKill` may pass NULL (code-review rule, covered by `kill-switch` tests in `live-guard.service.spec.ts`). `live_global_kill` has SELECT for every session and no write grant. Requires 0002 and 0006.

## Routes and route-order
- Session (`SessionGuard`, CSRF global): `GET live/settings`, `PUT live/settings/opt-in`, `PUT live/settings/kill-switch`, `GET|POST live/targets`, `GET live/targets/:id/challenge`, `POST live/targets/:id/verify|revoke`, `PUT live/targets/:id/caps`, `GET live/audit`. Owner-only checks are in the service (role from the session).
- Worker (`WorkerTokenGuard`, scope `live`, `@SkipCsrf`): `POST internal/live/authorize|heartbeat|finish`. Block `/v1/internal/*` at the reverse proxy.
- Operator (`x-operator-token`, `@SkipCsrf`): `POST internal/live-operator/global-kill`.
- No overlap with existing controllers (`live/`, `internal/live`, `internal/live-operator` are new prefixes). `main.ts`: nothing needed (global prefix `v1` already applies).

## Queue / worker / token registrations (for 5b, not done here)
- The 5b `live-scan` worker obtains a token with `signWorkerToken({orgId, scope:'live'})`, calls `authorize` **when the job starts** (never at enqueue), connects only to `pinnedIp` using `createPinnedLookup`/`assertPeerIsPinned`/`PinnedHttpClient` logic (Host and SNI = real host), heartbeats every `heartbeatSeconds`, stops on `stop:true` or on a failed heartbeat, then calls `finish`. Anything other than `decision:'allow'` means do not run.
- No queue is created by 5a (`live-scan` queue belongs to 5b).

## Gate and flag behaviour
- Flag off: `authorize` refuses `feature_disabled`; `POST live/targets`, `.../verify`, `PUT settings/opt-in` answer 503 `live_scan_disabled`. Reads, revoke, caps, audit and kill-switch ON still work (you can always see and stop).
- Opt-in needs an **owner**, the current `ackVersion` and `ackConfirmed:true`; writes an append-only `live_gate_acks` row (sha256 of the exact text) and audit rows.
- Web must show plainly that live scanning is off by default, the acknowledgement text (`LiveSettingsDto.ackText`), and map refusal codes with `LIVE_REFUSAL_COPY`.

## Web menu / pages (not built by 5a)
A settings page (suggest `/settings/live-scanning`) for opt-in, targets, challenge instructions, verify, caps, kill switch and the audit list, plus a link from Sidebar. Needs "What is this page?" box and honest empty states. Text only.

## CI
No new job. Specs run in the existing API jest job. Migration 0027 must be in the migration-apply step. Add `0027` to any RLS-coverage test list (`tests/` RLS isolation suite) if one enumerates tables.

## IMPLEMENTED_MODULES / MODULE_CHECKS
None (5a adds no module or check). 5b modules 07/08 must treat a refused or missing lease as **not assessed**, never passed.

## Legally sensitive
Ownership attestation text (`G5_ACK_TEXT`), k6 AGPL packaging, ZAP packaging/licence, Terms of Service, unauthorised-access exposure, scanner abuse contact. All listed with checkboxes in `docs/live-gate-G5.md`. The flag must not be enabled before sign-off.

## Open questions
1. Hard caps (`LIVE_HARD_CAPS`, `LIVE_KIND_CAPS`, `LIVE_ABUSE_LIMITS`) and the 30-day re-verify TTL: owner to confirm against plan definitions.
2. Allowed target ports (80, 443, 8080, 8443): confirm.
3. Per-host limits are per org only; a cross-org per-host cap needs a non-tenant table. Decide if needed.
4. Should an owner withdrawing opt-in also bulk-kill leases now? Currently running leases stop at the next heartbeat (<= 5 s) with `opt_in_withdrawn`.
5. Mirror `live_audit` into the global `audit_log` for the org audit viewer? Not done to keep one append-only trail per concern.
