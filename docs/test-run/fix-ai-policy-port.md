# Fix: bind AI_POLICY_PORT (2026-12-07)

Change
- New apps/api/src/ai/ai-policy.adapter.ts (AiPolicyAdapter): FEATURE_AI_ENABLED + LLM config, then AiSettingsService.loadGatewayState (DbService.withTenant, bound params, read-only) and the gateway's own resolveCandidates(state, 'triage', config): org opt-in, legacy org_policies switch, policy tier, standard acceptance, usable provider. Fails closed on any error.
- ai.module.ts: { provide: AI_POLICY_PORT, useExisting: AiPolicyAdapter }.
- llm.module.ts: exports AiSettingsService and LLM_CONFIG (module is global).
- Hook order unchanged: flag off -> skipped/feature_disabled (feature-off routes still 503, untouched); not final -> audit_not_final; policy -> skipped/policy_blocked, nothing enqueued, no gateway call, so no blocked_policy row. Gateway block untouched (defence in depth). No severity/status/outcome writes.
- New spec apps/api/src/ai/ai-policy.adapter.spec.ts (11 tests); no existing spec changed.

Commands
- cd apps/api && npx tsc --noEmit -p tsconfig.json  -> no errors
- cd apps/api && npx jest --runInBand src/ai src/llm  -> Suites 18 passed/18; Tests 347 passed/347
Not run: e2e stack, migrations, containers (per instructions); the live e2e should now see 0 blocked_policy rows for an AI-off org.
