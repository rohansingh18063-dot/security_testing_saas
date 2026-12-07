# p2 api core (auth, orgs, db, config, common, health, main, migrate)

Commands: `pnpm --filter @audit/api exec tsc --noEmit -p tsconfig.json`; `pnpm exec jest src/auth src/orgs src/db src/health --runInBand` (in apps/api).
Results: typecheck - 3 errors in my dirs (db.service.spec.ts `guc` possibly undefined), fixed; none remain in my dirs (other dirs' errors belong to p3/p4/p5). Jest: 13 suites, 113 tests passed (config/common have no specs). Jest is slow on Windows (ts-jest, 20-150 s per suite when run in parallel); use --runInBand.
Fixes: db.service.spec.ts (`queries[1]!`); LoginThrottle now implements OnApplicationShutdown (quit(), disconnect() fallback) + 3 tests; main.ts calls app.enableShutdownHooks() (was missing, so no shutdown hook would have fired).
Verified: RFC 6238 vectors in totp.spec.ts pass; argon2 0.41.1 loads and hashes argon2id on Node v24.12.0 (prebuild OK).
Open: jest prints "worker failed to exit gracefully" in parallel mode (possible open handle, not investigated); no lint script for api; db/migrate.ts not run against Postgres (not asked); DbService pool closes via onModuleDestroy.
