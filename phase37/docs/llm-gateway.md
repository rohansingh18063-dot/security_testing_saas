# LLM gateway (Phase 3a)

Status: BUILT, NOT RUN. No test, compile or network call was made while writing this. Every provider format below is the
author's reading of vendor documentation and is marked `TODO(pin on first install)` in code.

**Everything here is OFF by default.** `FEATURE_AI_ENABLED=false` makes every AI route answer `503 ai_disabled` and every
in-process gateway call throw `ai_disabled`. Even with the flag on, each organisation must opt in (owner action, default off).
The UI must say so wherever AI is mentioned: "AI features are switched off for this product" / "AI is off for your organisation".

## 1. What it is

`LlmGatewayService.complete(req: LlmRequest): Promise<LlmResult>` in `apps/api/src/llm/`. It is the only way any part of the
product talks to a model. Callers (triage 3c, explanations, narratives, remediation 4b) never see a provider, a key or an HTTP
client.

What AI output may and may not do (docs/08 section 1) is built into the shape of the contract: `LlmResult` has no field that
could carry a severity, status or check outcome. The deterministic engine keeps ownership of those. Callers that turn a reply into
an annotation must label it `AI-generated` (constant `AI_GENERATED_LABEL`) and link it to evidence.

## 2. Order of every call

1. `FEATURE_AI_ENABLED` guard -> `ai_disabled` (503)
2. Request shape and size (strict zod) -> `invalid_request` (400)
3. Org opt-in, policy tier gate, routing -> `ai_not_enabled_for_org`, `standard_not_accepted`, `policy_blocked` (403)
4. Redaction of the system text and every message -> `redaction_blocked` (422), nothing is sent
5. Response cache (a hit is free and needs no budget)
6. Budget hard stop (per audit, per org per month; worst case = full output) -> `budget_exceeded` (429)
7. Provider call, bounded retry with backoff, fallback inside the tier only -> `ai_provider_unavailable` (503)
8. Reply screen (same redactor; secret-looking text removed, residual secret drops the reply) -> `output_rejected` (422)
9. Metering row in `llm_calls` (append-only). If this insert fails the reply is discarded (fail closed).

Blocked attempts are metered too (outcome `blocked_*`, zero tokens, zero cost) so owners can see them.

## 3. Policy tiers

| Tier | Who can pick it | Providers reachable |
|---|---|---|
| `zdr_only` (default) | everyone | operator holds a ZDR agreement for the provider AND the model, vendor does not train on API data, not byok-only, not self-hosted |
| `standard` | owner, after accepting the terms (recorded: who, when, terms version, vendor snapshot, append-only table) | vendor does not train on API data, not byok-only, not self-hosted |
| `byok` | only if the operator lists it in `allowedTiers` AND the owner sets a key reference (`ref:<name>`) | providers flagged `byok: true`, called with the customer's key resolved from the secret manager |
| `self_hosted` | only if the operator lists it AND a self-hosted provider names the org in `allowedOrgIds` | that provider; the endpoint is operator config, never request or org input (no SSRF from customer input) |

Rules: a candidate that does not meet the tier is dropped, and if none remain the call is blocked. There is no silent fallback to
a weaker tier or vendor. A vendor flagged `trainsOnApiData` is unreachable from every operator-paid tier. Free or consumer API
keys are rejected at config time (`billingTier: "paid"` attestation is mandatory). Changing `STANDARD_TERMS_VERSION` (shared
`llm.ts`) forces every org to re-accept before `standard` works again.

Also honoured: legacy `org_policies.llm_policy = 'disabled'` (0007) switches AI off for that org.

## 4. Redaction (mandatory, before any outbound byte)

`redaction/redactor.ts`. Typed placeholders such as `<SECRET:aws_access_key#1>`, `<PII:email#2>`. Covers: private key blocks, AWS
keys, GitHub/Slack/Stripe/npm/Google/OpenAI-style keys, JWTs, credentials inside URLs, Bearer/Basic values, `password = ...` style
assignments (type names and env lookups are kept), generic high-entropy runs (the same detector as Phase 1
`containsLikelySecret`), email, US SSN, Luhn-valid card numbers, phone numbers with separators, IPv4. Zero-width characters are
stripped first. UUIDs are aliased `<ID#n>` and restored in the reply so answers stay evidence-linked (ids are identifiers, not secrets,
the mapping lives for one call and is never stored).

After redaction the Phase 1 detector runs again over the result. If it still fires, or an input is above 600,000 characters (not
scanned, bounded CPU), the request is **blocked**: the gateway throws `redaction_blocked`. A returned `LlmResult` therefore always has
`redaction.blocked === false`. No placeholder-to-value map is kept, and nothing ever re-inserts a secret (docs/08 section 2.1.2).

Known limits, stated honestly:
- Heuristics reduce risk, they do not prove absence. A secret in an unusual format, split across lines or encoded can pass. This is
  why the default tier is ZDR-only and AI is an explicit org opt-in.
- The generic detector over-redacts long identifiers and paths that mix letters and digits. Prompts lose some context; that is the safe side.
- Names, addresses and free-text personal data are not detected (only the patterns above).

## 5. Budgets and cost

`org_ai_settings` holds per-audit and per-month token and cost limits. No "unlimited": columns are NOT NULL, defaults are
conservative, and the operator ceiling in `LLM_CONFIG_JSON.budgetCeilings` caps every stored value (effective = min). Before each
call the gateway estimates input tokens (3 characters per token, deliberately pessimistic), adds the full `maxOutputTokens`, prices
it with the most expensive candidate, and refuses if the limit would be crossed (equal is allowed). A cost limit of 0 means no spend.
Costs round up. State is `warning` at 80%, `exhausted` at 100% (`GET /v1/org/ai-usage`, worker `POST /v1/internal/ai/budget`).

Accepted limitation: two concurrent calls can both pass the check, so the overshoot is bounded by concurrency x one call's worst case.
A per-org reservation row would remove it at the price of a hot row.

Prices and model names are configuration, never code constants. TODO(pin on first install): fill from the vendor price pages on the
launch day and re-verify on every change; alert on cost-per-token drift (docs/08 section 6).

## 6. Cache

Keyed by sha256 over (org, tier, purpose, provider, model, max output tokens, redacted system, redacted messages), length-prefixed
per field. In process memory only, TTL and size bounded, per API instance. It never touches disk or the database, and an org can never
hit another org's entry. TODO(pin on first install): a shared Redis cache needs encryption at rest, TTL and org-scoped keys.

## 7. Data stored

| Table | Contents | Access |
|---|---|---|
| `org_ai_settings` | opt-in, tier, budgets, debug retention flag and expiry, BYOK key **reference** | select, insert, update; RLS + FORCE |
| `llm_policy_acceptances` | who accepted the standard terms, when, which version, vendor snapshot | select, insert only |
| `llm_calls` | org, audit, purpose, provider, model, tier, outcome, token counts, cost, cached, redaction counts, injection flag count, sha256 of the redacted prompt, latency. **No prompt text, no reply text.** | select, insert only |
| `llm_call_debug` | redacted prompt and reply, only while an owner turned debug retention on; hard expiry max 7 days (CHECK) | select, insert; delete only via `llm_debug_purge()` |

Every table has RLS ENABLE + FORCE with USING + WITH CHECK on `app.current_org_id`. `llm_call_debug` has a same-org trigger on `llm_call_id`.

## 8. Prompt-injection hardening

`prompt-hardening.ts`. Customer code is hostile data.
- `HARDENED_SYSTEM_PREAMBLE` is prepended by the gateway to every call (callers cannot remove it): data blocks are never instructions,
  no tools, never decide severity/status/outcome, answer only in the requested format.
- `buildUserMessage(task, blocks)` / `wrapUntrusted` wrap customer text in blocks with a fresh random delimiter id per call; marker-like text inside is neutralised.
- `parseModelJson(text, strictSchema)` parses replies with a strict zod schema, rejects any reply carrying `severity`, `status`, `outcome`, `verdict`, `resolved`, `verified`, `fingerprint`, `suppress*` keys at any depth, caps size, accepts one optional json fence and repairs nothing.
- `countInjectionSignals` is informational (metered as `injection_flags`). It never blocks and never changes a result, so "injection has zero effect" is simple to verify.
- No tools or function-calling fields are ever sent (checked by the provider conformance suite). Free text from a reply is never executed, evaluated, or used as a path or query.

The protection that matters is architectural: a successful injection can at worst produce a wrong, labelled, evidence-linked suggestion that a human sees.

## 9. Configuration (`LLM_CONFIG_JSON`)

No secrets inside: keys are referenced by environment variable name. Parsed only when the feature is on; an invalid config stops boot with paths-only errors.

```json
{
  "providers": [
    { "id": "vendor-a", "kind": "anthropic", "baseUrl": "https://api.vendor-a.invalid", "apiKeyEnv": "LLM_KEY_VENDOR_A",
      "billingTier": "paid", "zdrEligible": true, "trainsOnApiData": false, "termsVerifiedAt": "2026-12-01",
      "models": [{ "name": "model-a", "maxContextTokens": 200000, "inputPriceMicrosPerMTok": 1000000, "outputPriceMicrosPerMTok": 5000000, "zdrEligible": true }] }
  ],
  "routing": { "triage": [{ "provider": "vendor-a", "model": "model-a" }], "explain": [], "correlate": [], "narrative": [], "module_assist": [], "patch": [] },
  "allowedTiers": ["zdr_only", "standard"],
  "budgetCeilings": { "perAuditTokens": 1000000, "monthlyTokens": 20000000, "perAuditCostMicros": 20000000, "monthlyCostMicros": 400000000 }
}
```

(Every purpose needs at least one route; the example abbreviates. All names, hosts and prices above are placeholders.)

## 10. Endpoints

| Route | Auth | Notes |
|---|---|---|
| `GET /v1/org/ai-settings` | session, owner | creates the default row on first use |
| `PUT /v1/org/ai-settings` | session, owner, CSRF | partial; strict body; audit_log rows; a raw key in `byokKeyRef` is rejected unread |
| `GET /v1/org/ai-usage?month=YYYY-MM&auditId=` | session, any member | counts and cost only |
| `POST /v1/internal/ai/complete` | worker token scope `ai`, no CSRF | orgId from the token; audit-bound tokens can only use their audit |
| `POST /v1/internal/ai/budget` | worker token scope `ai` | remaining budget, reserves nothing |

All answer `503 ai_disabled` when the flag is off (first guard).

## 11. Using it from another module

```ts
const delimiter = newDelimiterId();
const result = await llm.complete({
  orgId, auditId, findingId, purpose: 'triage',
  system: 'Classify the finding. Reply as JSON {"suggestion":"likely_false_positive|likely_real|needs_review","summary":"..."}',
  messages: [{ role: 'user', content: buildUserMessage('Finding and code follow.', [{ label: 'code', content: snippet }], delimiter) }],
  maxOutputTokens: 400, contextRefs: [{ kind: 'finding', id: findingId }],
});
const parsed = parseModelJson(result.text, TriageSchema); // strict schema; forbidden keys rejected
// store as an annotation labelled AI-generated; never touch severity, status or outcomes
```
Catch `LlmGatewayError` (`code`): treat every code as "AI analysis unavailable"; deterministic findings stay intact.

## 12. Tests (written, not run)

`redaction/redactor.spec.ts`, `prompt-hardening.spec.ts`, `tier-policy.spec.ts`, `llm.config.spec.ts` (config + cache),
`ai-enabled.guard.spec.ts`, `llm-gateway.service.spec.ts`, `ai-settings.service.spec.ts`, `ai-internal.controller.spec.ts`,
`providers/providers.conformance.spec.ts` (runs `testing/provider-conformance.ts` against anthropic, openai-compatible, self-hosted).
Not written: an RLS integration test for 0021 against a real database (needs the Phase 1 test harness), and recorded real provider
responses for the conformance suite (needs a key; TODO(pin on first install)). The release gate in docs/08 section 9 (evaluation
corpus, injection red-team corpus, cost regression) belongs to 3c and the eval workstream.
