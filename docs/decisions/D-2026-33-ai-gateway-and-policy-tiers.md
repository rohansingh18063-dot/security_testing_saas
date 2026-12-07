# D-2026-33: AI gateway and policy tiers (Phase 3a)

Status: Proposed - owner to confirm

```
Decision ID: D-2026-33
Date: 2026-12-02
Decision:
  1. One server-side LLM gateway (apps/api/src/llm, migration 0021) is the only path to any model. Workers call it through an internal endpoint (worker scope `ai`); no other code holds a provider key or URL.
  2. Policy tiers per org, default `zdr_only` (data goes only to providers with a recorded zero-data-retention contract). `standard` needs a per-org acceptance of STANDARD_TERMS_TEXT (version 2026-12-v1). BYOK and self-hosted tiers are separate and fail closed.
  3. FEATURE_AI_ENABLED is OFF by default (zod enum true/false, default false, so a typo stops boot) AND an org must opt in (`org_ai_settings.ai_enabled`, default false). Either off = 503 `ai_disabled`.
  4. Redaction and secret-scrub happen before any text leaves; per-org monthly budget with a hard stop; debug retention up to 7 days of redacted text, purged by `llm_debug_purge()` (schedule at least hourly).
  5. Providers staged: Anthropic and OpenAI-compatible. Gemini/Vertex deliberately absent (docs/08 section 8). The real HTTP client is NOT wired: `LlmModule.register()` refuses every call (`not_wired`).
Options considered: One gateway vs each feature calling a vendor SDK (rejected: no single place for policy, budget, redaction). Opt-in per org only vs platform flag plus per-org opt-in (chosen: both). Default tier `standard` vs `zdr_only` (chosen `zdr_only`).
Evidence (links to docs/spikes/reports): docs/phase37/notes/3a-llm-gateway.md; docs/llm-gateway.md; phase37/INTEGRATION-PLAN.md C12, C14, C22, C27, C28. Written by reading only; nothing was run before the merge test stage (docs/test-run/phase37-*.md hold the first results).
Decided by: not yet (owner to confirm; builder proposal written during the Phase 3-7 merge)
Consequences / docs to update: Gate G3 (design-partner beta) must pass before FEATURE_AI_ENABLED is true with real customer code. Retire legacy `org_policies.llm_policy` and `monthly_ai_budget_cents` after /settings/ai ships (C28). Two classes named AiEnabledGuard exist by design (503 in llm, 409 in ai); never import by bare name from a barrel (C14). Update docs/08 and the sub-processor list when a vendor is added.
Open decisions:
  - DPA, zero-data-retention terms and covered model list per vendor (lawyer, owner); `zdrEligible: true` only where a contract exists; re-verify `termsVerifiedAt` quarterly.
  - Counsel review of STANDARD_TERMS_TEXT and tier copy; changing it needs a version bump.
  - Per-org self-hosted endpoints are stored and validated but the gateway does not use them until a `LlmEndpointService.resolveForUse` hook exists (C22).
  - Shared (Redis) response cache vs per-instance memory; budget overshoot under concurrency (accept or add a reservation row).
  - Debug retention (7 days of redacted text) needs privacy-policy and sub-processor wording.
Review date: at the next gate review, and before any flag in this area is turned on in a real environment
```
