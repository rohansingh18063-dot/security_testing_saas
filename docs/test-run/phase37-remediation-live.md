# phase37 remediation / sandbox / github-write / live-targets / live-results (api)

## Commands and results
- `cd apps/api && npx tsc --noEmit -p tsconfig.json`: started with 129 errors in my dirs, now 0 in my dirs (errors remain in other owners' dirs: ai, crypto-keys, rbac, llm, advisory, readiness, audits.module).
- `npx jest --runInBand src/remediation src/sandbox src/github-write src/live-targets src/live-results`: 26 suites, 412 tests, all pass (first run 25/408 before adding the guard spec).
- SQL prepare as audit_app (localhost:55432, migrations 0024-0028 applied): extracted 110 SQL literals from my non-spec files with the TS compiler (constants resolved), `PREPARE` each in a rolled-back txn: 108 prepared OK, 0 failed, 2 skipped (fixed `FOR UPDATE` fragment on live-targets.repo.ts:208 and :339; same base SELECT prepared elsewhere). Script: scratchpad prep.cjs (not in repo).
- `tests/tenant-isolation`: remediation-db.test.ts 30/30 (approval trigger, apply-without-approval, verified needs evidence), phase37-catalog.test.ts 65/65.

## Fixes (my files)
- github-write/pr-body.ts: raw U+2028/U+2029/U+200B characters in a regex/string broke parsing (TS1161); now escaped.
- live-targets/target-validator.ts: imported non-existent `toASCII` from node:url; removed (URL hostname is already punycoded).
- sandbox specs imported vitest (api is jest): removed import.
- remediation/*, sandbox.service.ts, github-write/remediation-patch-source.ts: ~110 noUncheckedIndexedAccess errors fixed (`??`, `!`, `requireParam` in fix-templates which now throws bad_param instead of passing undefined); specs typed likewise. No assertion weakened.
- Invariant "503 when off": github-write feature_disabled 403->503; SandboxGateGuard flag-off 403->503 mode_b_disabled (other closed parts stay 403). New spec sandbox-gate.guard.spec.ts (4 tests). Logged in CONTRACT-CHANGES.md.

## Invariants verified by tests
apply without approval (service + DB trigger); default-branch/protected-branch push refused before any GitHub call; write token one repo, three permissions, client source never logs; Mode B needs flag + org opt-in + G4 ack (decide table + guard); live guard rejects unverified, private, loopback, link-local, metadata, rebinding (single resolve+pin, mixed records, IPv6/mapped); org and global kill switch plus env lever stop leases/queued runs; verified only with tests + rescan + evidence.

## Remaining / for the owner
- Other owners' tsc errors (list above) will fail their ts-jest suites; not touched.
- Live-target role check on PUT live-results/audits/:id/target already wired by the integrator (see CONTRACT-CHANGES).
- No real external call made; Mode B/live scan not exercised.
