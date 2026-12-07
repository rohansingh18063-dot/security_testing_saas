# Integration note: 3a-llm-gateway

Owner: 3a. Staged under `phase37/`; nothing outside it was touched. BUILD ONLY, nothing was run or compiled.

## Staged files -> live paths
- `phase37/apps/api/src/llm/**` -> `apps/api/src/llm/**` (copy as is, including `testing/` and `*.spec.ts`)
- `phase37/packages/shared/src/llm.ts` -> `packages/shared/src/llm.ts`
- `phase37/apps/api/db/migrations/0021_llm.sql` -> `apps/api/db/migrations/0021_llm.sql`
- `phase37/docs/llm-gateway.md` -> `docs/llm-gateway.md`

## Edits to existing live files (yours to apply)

1. **Shared barrel** `packages/shared/src/index.ts`: add `export * from './llm.js';`.
   Exports: LLM_POLICY_TIERS, LlmPolicyTier(+Schema), LLM_PURPOSES, LlmPurpose(+Schema), DEFAULT_LLM_POLICY_TIER, ContextRef(+Schema), LLM_LIMITS,
   LlmMessageSchema, LlmRequest(+Schema), LlmResult, InternalAiCompleteRequest(+Schema), InternalAiBudgetRequest(+Schema), LLM_ERROR_CODES, LlmErrorCode,
   STANDARD_TERMS_VERSION, BYOK_REF_RE, AiBudgetSettings(+Schema), AiSettingsUpdateRequest(+Schema), AiSubProcessorDto, AiSettingsDto, AiBudgetState,
   AiUsageBreakdownRow, AiUsageDto, AiBudgetStatusDto, AI_GENERATED_LABEL. No name clash expected with other builders; 3c should import `AI_GENERATED_LABEL` from here instead of redefining it.

2. **AppModule** `apps/api/src/app.module.ts`: import `LlmModule.register({ httpClient: <real client>, keyResolver: <secret-manager resolver> })`
   from `./llm`. Plain `LlmModule.register()` is safe: its HTTP client refuses every call (`not_wired`) and BYOK fails closed. The module is
   registered `global: true`, so other modules (3b, 3c, 4b) inject `LlmGatewayService` without importing it. Register it exactly once.

3. **Worker token**: apply `integration/WORKER-SCOPE-EDIT.md` (single consolidated edit for ai, sandbox, remediation, live). Do not edit worker-token.ts separately. The audit orchestrator mints `signWorkerToken({ orgId, scope: 'ai', auditId })` for the AI worker.

4. **Exception filter** `apps/api/src/common/http-exception.filter.ts` (lines ~55-65): the 503 passthrough only knows `github_not_configured`. Generalise to a fixed table
   so these two 5xx codes reach clients with fixed text and everything else stays `internal_error`:
   ```ts
   const SAFE_503: Record<string, string> = {
     github_not_configured: 'GitHub integration is not configured',
     ai_disabled: 'AI features are switched off',
     ai_provider_unavailable: 'AI analysis is unavailable right now',
   };
   // inside `if (exception instanceof HttpException)`:
   const code503 = status === HttpStatus.SERVICE_UNAVAILABLE && typeof raw === 'object' && raw !== null ? (raw as { code?: unknown }).code : undefined;
   if (typeof code503 === 'string' && Object.prototype.hasOwnProperty.call(SAFE_503, code503)) { send(status, code503, SAFE_503[code503]!); return; }
   ```
   4xx codes (`policy_blocked`, `budget_exceeded`, `redaction_blocked`, ...) already pass through the existing custom-code branch ONLY IF they are in that branch's
   allowed list. Check lines ~71-79: if it restricts codes, add `ai_not_enabled_for_org, policy_blocked, standard_not_accepted, redaction_blocked, budget_exceeded, invalid_request, output_rejected`.
   Also `CODE_BY_STATUS` has no 429 entry for `budget_exceeded`'s status text issue: 429 -> `rate_limited` default is overridden by the custom code, which is intended.

5. **Env schema** `apps/api/src/config/env.schema.ts` (and `.env.example`, `apps/api` docs):

   | Name | Rule | Fake example | Default |
   |---|---|---|---|
   | `FEATURE_AI_ENABLED` | `z.enum(['true','false'])` | `false` | `false` |
   | `LLM_CONFIG_JSON` | optional string; REQUIRED when `FEATURE_AI_ENABLED=true`; JSON validated by `loadLlmConfig` at boot (do not duplicate the schema in env.schema, just require non-empty) | `{"providers":[...]}` (see docs/llm-gateway.md section 9) | unset |
   | one env var per provider named by `providers[].apiKeyEnv` | optional string, secret, never logged | `LLM_KEY_VENDOR_A=fake-key-not-real` | unset |

   Boot rule: when `FEATURE_AI_ENABLED=true` and `LLM_CONFIG_JSON` is missing or invalid the API must refuse to start (already done by `loadLlmConfig`, called from the module factory).

6. **Migration**: `0021_llm.sql` depends on `set_updated_at()` (0007), `organizations`, `users`, roles `audit_app` / `audit_migrator`. Run order after 0020.
   Schedule `SELECT llm_debug_purge();` (granted to `audit_app`) at least hourly, e.g. from the retention sweeper (Sprint 12). Org deletion cascades `llm_calls`/debug rows (FK ON DELETE CASCADE; unlike `audit_log`).

7. **npm deps**: none new in this module (nest, zod, node:crypto only). The real HTTP client the integrator supplies needs a library: TODO(pin on first install) (undici or global fetch).

8. **Runner / queue / worker registrations**: none for 3a. Queue `ai-triage` belongs to 3c. Worker token scope `ai` added in item 3. Workers call
   `POST /v1/internal/ai/complete` and `/budget` with `x-worker-token`.

9. **Proxy**: block `/v1/internal/*` from public traffic (already the rule for the other internal controllers).

10. **Web (not staged by 3a; no owned path)**: needs a Settings -> "AI settings" page (menu link in Sidebar under Settings) built against `GET/PUT /v1/org/ai-settings` and
    `GET /v1/org/ai-usage`. It must: start with the "What is this page?" box; show a banner when the API answers `503 ai_disabled` ("AI features are switched off for this product"; nothing else is offered);
    show org opt-in off by default; show the tier list from `availableTiers` with the sub-processor list and `termsVerifiedAt`; require an explicit confirm checkbox and the text of
    `standardTermsVersion` before `acceptStandardTerms`; show who/when of the acceptance; show debug retention with its mandatory hours and the expiry; render usage as text/tables (calls, cached, tokens, cost, remaining, state ok/warning/exhausted);
    say "AI-generated" wherever AI text appears (`AI_GENERATED_LABEL`). Text only, light pastel theme, no mock data. If no other builder owns this page, assign it.

11. **IMPLEMENTED_MODULES / MODULE_CHECKS**: none (the gateway is infrastructure, not an audit module).

12. **CI**: nothing new; the specs run under the existing `jest` setup (`.spec.ts`, jest globals).

## Route order
`/v1/org/ai-settings`, `/v1/org/ai-usage`, `/v1/internal/ai/complete`, `/v1/internal/ai/budget` are all literal; no clash with `org/policy|members`. No `main.ts` change.

## Gate / flag behaviour
- `FEATURE_AI_ENABLED` unset/false: `AiEnabledGuard` first on both controllers -> 503 `ai_disabled`; `LlmGatewayService.complete` and `budgetStatus` throw `ai_disabled`; config is not parsed; no provider is built; no DB access. Tested in `ai-enabled.guard.spec.ts` and `llm-gateway.service.spec.ts` (written, not run).
- Flag on: still needs `org_ai_settings.ai_enabled = true` per org (default false) and a tier-eligible provider.
- Other flags (MODE_B, REMEDIATION_WRITE, LIVE_SCAN, BILLING) are not touched by 3a.

## Legally / security sensitive (needs owner or counsel before enabling)
- The `standard` tier text (`STANDARD_TERMS_VERSION = '2026-12-v1'`) is a version label only: the actual wording, vendor DPAs, retention and training claims and the sub-processor list must be written and reviewed by counsel, and re-verified each quarter (docs/08 section 8). `termsVerifiedAt` and `zdrEligible` are operator assertions; false values would make our UI claims false.
- ZDR is a per-vendor contract; set `zdrEligible: true` only where the agreement and the covered model list exist.
- Customer source text goes to third-party vendors after redaction. Redaction is heuristic (see docs/llm-gateway.md section 4 limits). Do not market it as guaranteeing no sensitive data leaves.
- BYOK: key resolution needs a secret manager (docs/11); the default resolver returns null so BYOK fails closed. Design review before wiring.
- Self-hosted: endpoint is operator config only. The real HttpClient must apply per-provider egress rules; never allow customer-supplied URLs.
- Debug retention stores redacted customer-derived text for up to 7 days: privacy-policy and sub-processor implications.
- The real HttpClient must not follow redirects, must not log headers or bodies, and must enforce timeouts.

## Open questions
1. Who builds the AI settings web page (item 10)?
2. (resolved: the module is global, item 2.)
3. Shared (Redis) response cache: is per-instance in-memory acceptable for launch?
4. Budget concurrency: accept the documented overshoot or add a reservation row?
5. Batch / prompt-caching vendor features are not used (ZDR excludes some endpoints); revisit with the vendor capability matrix.
6. Provider list: Anthropic and OpenAI-compatible are staged; Gemini/Vertex is deliberately absent (docs/08 section 8: API variant not ZDR eligible; Vertex needs its own adapter and review).
7. The legacy `org_policies.llm_policy` / `monthly_ai_budget_cents` columns and their Settings UI overlap with `org_ai_settings`; recommend retiring the legacy UI field once the new page ships.
