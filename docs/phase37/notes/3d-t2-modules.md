# Integration note: 3d-t2-modules (Phase 3: T2 modules 02, 11, 19, 20, 12 static)

Everything below is for the integrator. All staged files were written, NOT run or tested. Paths are relative to the repo root unless marked `phase37/`.

## What was built

Deterministic Semgrep rule packs plus one shared runner per module (02, 11, 19, 20, 12), a static test inventory and committed-coverage import for module 12, an optional AI-explanation hook (off by default), honest check derivation, and a read-only API for scope and checks. No migration, no new table, no new worker-token scope, no new queue, no new image, no new npm dependency.

## 1. Shared barrel (packages/shared/src/index.ts)

Add:
```ts
export * from './checks-3d.js';   // T2_MODULE_CHECKS, T2_MODULE_IDS, T2_RULE_FOLDERS, TEST_AUDIT_INVENTORY_RULE_IDS, T2*Dto types
```
`checks-3d.ts` only imports TYPES from `./checks.js` and `./outcome.js`, so there is no runtime cycle.

## 2. MODULE_CHECKS / IMPLEMENTED_MODULES

- `packages/shared/src/checks.ts`: merge the staged map. Simplest, at the bottom of the file after `MODULE_CHECKS` is declared (type-only import avoids a cycle, but `T2_MODULE_CHECKS` is a value, so import it in `checks.ts` from `./checks-3d.js` and spread): `'02': ..., '11': ..., '19': ..., '20': ..., '12': ...` or `...T2_MODULE_CHECKS`. If the integrator prefers no import from `checks.ts` to `checks-3d.ts`, copy the five entries literally; the file is the source of truth either way.
  - Check ids: `02 authz_static_rules`, `11 errors_logging_static_rules`, `19 reliability_static_rules`, `20 ai_security_static_rules` (all mandatory); `12 test_inventory` (mandatory), `12 test_quality_static` (mandatory), `12 test_coverage_import` (optional).
- `IMPLEMENTED_MODULES` (wherever it lives, `modules.ts`): add `'02', '11', '19', '20', '12'`.
- Module 21 (policy engine, another owner): all `mandatory: true` checks above must be `passed` before a verdict can be 'ready'. A `not_assessed` T2 check (language not covered) correctly blocks 'ready'.

## 3. Worker runner registration (workers/audit-worker/src/runners/index.ts)

```ts
import { authzRunner, errorsLoggingRunner, reliabilityRunner, aiSecurityRunner, testAuditRunner } from './t2/index.js';
registry.set('02', authzRunner);
registry.set('11', errorsLoggingRunner);
registry.set('19', reliabilityRunner);
registry.set('20', aiSecurityRunner);
registry.set('12', testAuditRunner);
```
Copy `phase37/workers/audit-worker/src/runners/t2/**` into the live tree unchanged (it imports `../../runner.js`, `../../api-client.js`, `../../config.js`, `../../log.js`, `../../sandbox/container.js`, `../appsec/language-scan.js` is NOT imported; the T2 coverage walk is its own file). It imports `semgrepAdapter` from `@audit/scanners`.

- Config: reuses `SCANNER_IMAGE_SEMGREP` and `RULES_DIR` (read from `process.env`, same as the AppSec runner). Each runner mounts ONLY its own subfolder (`$RULES_DIR/auth`, `errors`, `reliability`, `ai-security`, `test-audit`) read-only at `/rules`.
- Worker-token scope: existing `'audit'` (findings ingest + module result). No `'ai'` scope is used by this package (the hook gets no network or token; see 7).
- Queues: none. Container: same hardened semgrep container (no network, workspace read-only). Customer code is never executed.

### REQUIRED hub change: stop module 01 from absorbing T2 rules

`workers/scanners/semgrep/src/adapter.ts` and the AppSec runner mount the WHOLE `rules/semgrep` folder, so after the new folders are copied in, module 01 would also run the T2 rules and report them as module 01 findings (duplicates, wrong module). Minimal fix in the adapter's `parse` loop, next to the existing `api-route-` skip:
```ts
const lastSeg = r.check_id.split('.').pop() ?? '';
if (lastSeg.startsWith('t2-')) continue; // Phase 3d rules belong to modules 02/11/19/20/12
```
(Cleaner alternative: change the AppSec runner to mount only `js-ts`, `python`, `api-routes`; that needs a multi-mount or a `--config` list in the Dockerfile ENTRYPOINT, a bigger change.) Also note module 01 scan time grows slightly while the extra rules are still loaded.

## 4. API (apps/api)

Copy `phase37/apps/api/src/t2/**`. No migration (0023 is reserved for 3d but NOT used: please free it).

- `AppModule` imports: `T2Module` (from `./t2/t2.module`). It imports `DbModule` and `AuthModule` only.
- New route (session auth, GET only, no CSRF): `GET /v1/security/t2/:moduleId?projectId=<uuid>` for module ids 02, 11, 19, 20, 12. Returns scope-aware checks, languages assessed and NOT assessed, hypothesis count, AI hints (only when status 'ok') and, for module 12, the static test inventory. Response type: `T2ModuleScopeResponse` (checks-3d.ts). Two fixed segments after `/security`, so no route-order conflict; no `:id` param routes exist under `security/`.
- No internal/worker controller was added: findings and module result travel over the existing endpoints (scope `'audit'`).

### REQUIRED hub change: check derivation (apps/api/src/overview/check-results.service.ts)

The generic rule (completed with zero findings = passed) would label a project with uncovered languages as passed. In `deriveModuleChecks`, before the `planned.map(...)`:
```ts
import { T2_MODULE_IDS } from '@audit/shared';
import { deriveT2Checks } from '../t2/t2-checks.mapper';
// in ModuleFacts: t2RuleCounts?: Record<string, number>
if ((T2_MODULE_IDS as readonly string[]).includes(mod.module_id)) return deriveT2Checks(mod, facts.t2RuleCounts ?? {});
```
and in `CheckResultsService.deriveAndStore`, inside the module loop:
```ts
import { loadT2RuleCounts } from '../t2/t2-facts';
if ((T2_MODULE_IDS as readonly string[]).includes(m.module_id)) facts.t2RuleCounts = await loadT2RuleCounts(client, ctx.auditId, m.module_id);
```
`deriveT2Checks` returns `DerivedCheck[]` in the same shape; it reuses `moduleWideVerdict` from the same file (no duplicated logic). Idempotent like the rest (insert is `ON CONFLICT DO NOTHING`).

### Optional: generic findings list routes (apps/api/src/security-modules)

`phase37/apps/api/src/t2/t2-module-specs.ts` exports `ModuleSpec` objects (`AUTHZ_SPEC`, `ERRORS_LOGGING_SPEC`, `RELIABILITY_SPEC`, `AI_SECURITY_SPEC`, `TEST_AUDIT_SPEC`) grouped by rule with the rule title. To list findings add methods to `SecurityModulesService` (`authz`, `errorsLogging`, `reliability`, `aiSecurity`, `testAudit` calling `this.forModule(SPEC, user, projectId)`) and GETs `security/authz`, `security/errors-logging`, `security/reliability`, `security/ai-security`, `security/tests` to its controller. The check shown by that generic list is the single spec check; the web page must take checks and scope from `/security/t2/:moduleId`, not from the generic list.

## 5. Env vars

No new env var is introduced. Read by this package:

| Name | Rule | Fake example | Default |
|---|---|---|---|
| `SCANNER_IMAGE_SEMGREP` | existing, image tag | `audit-scanner-semgrep:local` | `audit-scanner-semgrep:local` |
| `RULES_DIR` | existing, folder holding `auth/ errors/ reliability/ ai-security/ test-audit/` | `./rules/semgrep` | `./rules/semgrep` |
| `FEATURE_AI_ENABLED` | defined by 3a (`z` boolean, default false). Read here ONLY as the string `'true'` to allow the optional AI hook | `false` | `false` |

## 6. npm deps

None.

## 7. AI assistance (default OFF)

- `T2AiAssist` (`runners/t2/types.ts`) is an optional dependency of the runner, `undefined` by default. It runs only when `FEATURE_AI_ENABLED === 'true'` AND a helper was injected through `createT2Runners({ ai })` at the worker composition root (nobody injects one yet; 3c/3a own that wiring).
- The helper receives metadata only (rule id, path, line, hypothesis flag): NO source text, snippet or message, so no secret and no prompt-injection text from customer code can reach a model through this hook. If a real helper wants code context it must go through `LlmGatewayService` (3a) with redaction.
- Its output is untrusted and re-validated (`ai-assist.ts`): fixed label `AI-generated`, only whitelisted keys (so no severity, status or check outcome field can survive), every hint must sit inside the line range of a finding this run produced, summary capped at 500 chars. A throwing helper changes nothing. Hints are produced AFTER findings are posted and cannot alter them. The API re-validates again before returning them (`t2-scope.service.ts`). AI hints do not feed `deriveT2Checks`.
- The result summary carries `aiAssist: { label, status: 'disabled'|'ok'|'failed', dropped, hints }`. UI: show "AI-generated" on every hint; when status is 'disabled' say "AI explanations are switched off".
- Tests (written, not run): `semgrep-runner.test.ts` (flag off with helper injected = never called; flag on = validated hints only; throwing helper = module still completes), `ai-assist.test.ts`, `t2-checks.mapper.spec.ts`.

## 8. Gate and flag behaviour

- `FEATURE_MODE_B_ENABLED` / G4: not used. Module 12 is STATIC only: it reads test files, never runs them (`testsExecuted: false` is written into the summary and returned by the API). Running tests (and measuring coverage) is Phase 4 and gated.
- `FEATURE_REMEDIATION_WRITE_ENABLED`, `FEATURE_LIVE_SCAN_ENABLED`, `FEATURE_BILLING_ENABLED`: not used.
- `FEATURE_AI_ENABLED`: see 7. Say in UI and docs that AI explanations are off by default.

## 9. Web (not built here; for the web owner and the integrator)

Menu links (Sidebar / ModuleTheme are hub files): `/security/authz` (02, "Login and access"), `/security/errors-logging` (11, "Errors and logging"), `/security/reliability` (19, "Reliability"), `/security/ai-security` (20, "AI and LLM safety"), `/security/tests` (12, "Tests"). Light pastel themes.
Page requirements this package's data is shaped for:
- Start with a "What is this page?" box. Use `scopeStatement` and `languagesAssessed` / `unassessedLanguages` verbatim; show unassessed languages as "Not assessed", never as passed. Never write "secure"; write "no issues found in the assessed scope".
- Mark findings whose title starts with "Possible:" as leads ("a person has to check this"); their severity is already capped at low.
- Module 12: show counts as "about N" (`approximate: true`), say "Tests were not run", show coverage as "reported by the repository, not measured by this audit" (`verified: false`), show `no_coverage_report` honestly.
- AI hints: badge "AI-generated" on each; show beside, never instead of, the deterministic result; text only (no HTML).
- Render every string as text (file paths and titles come from customer code).

## 10. CI jobs (.github/workflows/ci.yml, hub file)

Rule tests per folder, using the existing semgrep image or a pinned semgrep (TODO(pin on first install) the tag; the Dockerfile pins 1.95.0):
```
for d in auth errors reliability ai-security test-audit; do
  semgrep --test --config rules/semgrep/$d rules/semgrep/$d/tests
done
```
Run vitest for `workers/audit-worker/src/runners/t2/**` and jest for `apps/api/src/t2/**` through the existing package test commands (they match the default globs). None of these has been run yet.

## 11. main.ts / body limits

No main.ts change. The module result summary grows (rule hit counts, up to 50 AI hints of 500 chars, inventory with 20 file paths): roughly under 60 KB worst case. TODO(verify): the existing module-result endpoint's body limit and any result_summary size cap.

## 12. Legally / privacy sensitive

- Rules are original (Doc 13 Q2); they cite public CWE and OWASP identifiers only. TODO(verify): CWE-1427 (LLM prompting) and the "LLM0x:2025" OWASP LLM Top 10 labels used in rule metadata match the published lists; fix labels if not.
- Module 12 reads the contents of customer test files to count tests; only counts and file paths are stored, no test text. Module 11/02/20 findings drop or mask the matched line (credential-looking text redacted, CWE-532/798/522/312/200 snippets dropped entirely).
- Nothing is sent to any provider by default. Findings about a customer's code are tenant data (existing RLS applies; this package adds no table).

## 13. Findings contract notes

- Findings use the existing `FindingsIngestRequest`: `scanner: 'semgrep'` (rules) and `scanner: 'audit-t2-static'` (module 12 inventory finding `t2-test-none-found`), `ruleId` is the bare rule id (`t2-...`), never `confirmed` confidence. Hypothesis is not a schema field: it is encoded as title prefix "Possible:" plus confidence `potential` plus severity capped at `low`/`info`.
- Title is capped at 200 chars, description at 1000, evidence snippet at 200: TODO(verify) against `FindingsIngestRequestSchema` limits.
- The deterministic engine (finding severity engine, Sprint 6) still owns final severity; nothing here lets AI or a rule author raise it.

## 14. Open questions

1. Is findings ingest additive across two scanner batches for one module and audit (module 12 posts an `audit-t2-static` batch and then a `semgrep` batch)? If a batch replaces the module's findings, post the inventory finding in the same batch instead.
2. `FindingsIngestRequestSchema`: any module-id/scanner allow-list that must learn `02`, `11`, `19`, `20`, `12` and `audit-t2-static`? Any length limits below the caps used here?
3. Semgrep rules are unverified. Known risk spots (marked TODO in the files): decorator matching in `py-auth.yml` and `py-test-audit.yml`; `{ ..., role: "system", content: $X, ... }` taint sinks; the JSX `dangerouslySetInnerHTML` sink; f-string pattern in `py-errors.yml`; `metavariable-comparison` in `t2-auth-bcrypt-low-cost`; `$...A` params in `t2-test-no-assertion`. Fix by running `semgrep --test` first; failing rules should be fixed or dropped, never loosened to pass.
4. A hypothesis flag in the findings schema would be cleaner than the title/confidence encoding. Worth adding in Phase 3c's finding DTO work?
5. Ground-truth: `rules/semgrep/auth/GROUND-TRUTH-T2.md` proposes fixture additions (live fixtures untouched). Who edits `fixtures/*/ground-truth.json`?
6. Module 20 does not cover RAG-document injection or tool-call argument validation (static rules cannot decide them); module 14/others may.
7. Vue/Svelte files are reported as "not assessed" (the rules read plain JS/TS/Python files only), which turns a clean JS plus Vue project into `partial_language_coverage`. Conservative on purpose; revisit if too noisy.

## Staged files

See the final answer list. Rule folders: `phase37/rules/semgrep/{auth,errors,reliability,ai-security,test-audit}/` (rules, `tests/`, `README.md` and `GROUND-TRUTH-T2.md` in `auth/`).
