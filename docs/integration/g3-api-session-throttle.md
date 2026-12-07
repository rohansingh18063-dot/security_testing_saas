# g3 api-session-throttle: integration notes

## Migration
- `apps/api/db/migrations/0014_session_idle.sql`: adds `sessions.last_seen_at timestamptz not null default now()` and replaces `auth_get_session` (same signature, now VOLATILE because it writes). Sessions idle more than 30 minutes return zero rows, so `SessionGuard` answers 401. `last_seen_at` is touched at most once per minute. Existing sessions start their idle clock at migration time.
- Update `apps/api/db/README.md` line 141/171 (says the function is read-only): not done here (not owned).

## Wiring (integrators)
1. `apps/api/src/auth/auth.module.ts` providers: add `throttleRedisProvider` (import from `./redis.provider`). `LoginThrottle` receives it via `@Optional() @Inject(THROTTLE_REDIS)`; without it the throttle silently uses the in-memory fallback, so the provider MUST be added for production.
2. `apps/api/src/auth/auth.service.ts` lines ~91, 110, 115: **add `await`** to `throttle.assertAllowed(key)`, `throttle.recordFailure(key)`, `throttle.reset(key)`. They are now async. Without `await`, the 429 would become an unhandled rejection and the throttle would not block. (Coordinate with owner of auth.service for MFA, workstream G api-mfa.)
3. `apps/api/src/auth/auth.service.spec.ts` uses `new LoginThrottle()` (in-memory); still valid, but its throttle expectations need `await` if they call the methods directly.

## Env
- No new variables. Uses existing `REDIS_URL` (`z.string().url()`, e.g. `redis://localhost:6379`).

## Dependencies
- None new: `ioredis` 5.4.2 already in `apps/api/package.json`.

## Behaviour choices
- Key: `login:fail:` + sha256(`ip:lowercased-email`); no email or IP in Redis. Sorted set per key, 5 failures per 15 minutes, PEXPIRE one window.
- **Fail-open** if Redis is unreachable: attempts are allowed and a warn log with the error class only is written (availability over lockout). Brute-force protection is off during an outage; monitor the warn log "login throttle: redis unavailable". Switch to fail-closed by rethrowing in the catch blocks of `login-throttle.ts`.
- The throttle connection uses `enableOfflineQueue: false` and `maxRetriesPerRequest: 1` so a Redis outage fails fast rather than hanging logins.

## Unverified
- `session-idle.spec.ts` assumes a 43-char base64url string passes `looksLikeToken`; adjust if `cookies.ts` differs.
- The SQL idle behaviour itself has no test here (needs Postgres); add a DB-level test in tests/ if wanted.

## Other
- No IMPLEMENTED_MODULES, main.ts, CI, shared-export or web changes.
