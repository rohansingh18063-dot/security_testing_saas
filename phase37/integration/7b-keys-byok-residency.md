# Integration note: 7b-keys-byok-residency (Phase 7: per-tenant keys, BYOK / self-hosted LLM, data residency)

Built, not run. Design and threat notes: `docs/key-management.md`. Every item below is an edit to a file 7b does not own.

## 1. Files staged (all under phase37/)
`apps/api/db/migrations/0032_tenant_keys_residency_byok.sql`, `packages/shared/src/crypto-keys.ts`, `apps/api/src/crypto-keys/**`, `apps/api/src/residency/**`, `docs/key-management.md`.

## 2. Shared barrel (`packages/shared/src/index.ts`)
`export * from './crypto-keys';`
Needs `./llm` exported first or in the same barrel: `crypto-keys.ts` imports `BYOK_REF_RE` from `./llm` (3a). No name collisions expected (all new: `KEY_PURPOSES`, `KeyPurpose`, `ByokKeySetRequestSchema`, `ByokKeyDto`, `LlmEndpoint*`, `EndpointRejectionReason`, `EncryptionStatusDto`, `DataRegionSchema`, `ResidencyDto`, ...).

## 3. Nest modules (`apps/api/src/app.module.ts`)
```ts
CryptoKeysModule.register({ kmsClient: /* real adapter class, optional */ }),  // global
ResidencyModule,                                                               // exports ResidencyService, ResidencyGuard
```
Both import `DbModule` and `AuthModule`. Both throw at application start on missing/invalid config (names the variable). That is intentional: no usable KEK must never degrade to plaintext.
Cross-builder imports (must exist after merge): `../live-targets/ip-policy`, `../live-targets/target-validator` (type `DnsPort`), `../live-targets/dns-port` (`NodeDnsPort`) from 5a; `../llm/ai-enabled.guard` from 3a.

## 4. Env vars (add to `env.schema.ts`, `.env.example`; the loaders in the module also validate, so the schema entries can be optional strings)
| Name | Rule | Fake example | Default |
|---|---|---|---|
| KEY_PROVIDER | `local-dev` or `cloud-kms` | `local-dev` | `local-dev` |
| LOCAL_KEK_KEYS | local-dev only, `<ver>:<base64 of 32 bytes>` comma list; refused when NODE_ENV=production | `1:MDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDA=` (dev only, obviously fake) | none (required for local-dev) |
| LOCAL_KEK_CURRENT | one of the listed versions | `1` | highest listed |
| KMS_KEY_ID | cloud-kms; contains `{orgId}` in per_tenant mode | `alias/example-kek` | none |
| KMS_KEY_MODE | `shared` or `per_tenant` | `shared` | `shared` |
| CRYPTO_DEK_CACHE_TTL_SECONDS | 0..3600; also max time a shredded DEK works in another replica | `300` | `300` |
| CRYPTO_DEK_MAX_AGE_DAYS | 1..3650 | `90` | `90` |
| CRYPTO_ROTATION_BATCH | 1..500 | `50` | `50` |
| CRYPTO_ROTATION_JOB_ENABLED | exactly `true` to enable the in-process job | `false` | off |
| CRYPTO_ROTATION_INTERVAL_MINUTES | 5..10080 | `360` | `360` |
| LLM_SELF_HOSTED_ALLOWLIST | operator only; hosts, IPs, IPv4 CIDRs from /8 to /32; see doc section 7 | `llm.corp-models.com` | empty (public hosts only) |
| LLM_SELF_HOSTED_ALLOW_HTTP | exactly `true`; http only for allowlisted hosts | `false` | off |
| DEPLOYMENT_REGION | region id, required | `eu` | none (required) |
| DATA_REGIONS_ENABLED | comma list incl. DEPLOYMENT_REGION | `eu,us` | DEPLOYMENT_REGION |
| DEFAULT_DATA_REGION | one of enabled | `eu` | DEPLOYMENT_REGION |
| RESIDENCY_ENFORCEMENT | `enforce` or `record_only` | `record_only` | `record_only` |
| REGION_STORAGE_BUCKETS | `region=bucket` pairs, names only | `eu=audit-eu,us=audit-us` | empty |
| RESIDENCY_QUEUE_MODE | `cell` or `suffix` | `cell` | `cell` |

No feature flag of its own: BYOK and endpoint routes sit behind `FEATURE_AI_ENABLED` (3a `AiEnabledGuard`, default off). Residency enforcement is its own default-off switch.

## 5. npm deps
None. `node:crypto` only; `zod`, `pg`, `@nestjs/*` already present. A cloud KMS SDK is NOT added: the adapter implements the `KmsClient` port (`kek-provider.ts`). TODO(pin on first install): choose the provider SDK and verify how it exposes authenticated encryption context, then write the adapter.

## 6. Registrations
- Queues, workers, runner, worker-token scopes: none.
- Migration `0032` needs `0002` (organizations, audit_log) and the `audit_app` / `audit_migrator` roles. It creates two SECURITY DEFINER functions (`crypto_keys_orgs_needing_rewrap`, `crypto_keys_orgs_dek_due`) that return org ids only. Review them like the `auth_*` functions.
- Wire 3a's key resolver: `LlmModule.register({ keyResolver: ... })` takes a class. `ByokSecretsService.byokKey(orgId, ref)` has the `ApiKeyResolver.byokKey` signature but the interface also needs `operatorKey(envName)`. Add a small class in the integration layer that delegates `operatorKey` to 3a's `EnvApiKeyResolver` and `byokKey` to `ByokSecretsService`. 3a's `AiSettingsService` should also call `ByokSecretsService.exists(orgId, ref)` before saving `byokKeyRef` (today it only checks the pattern).
- Self-hosted tier: 3a's `SelfHostedProvider` takes its URL from operator config only. To use per-org endpoints the gateway must call `LlmEndpointService.resolveForUse(orgId, name)` and make the HttpClient connect to `pinnedAddresses[0]` with Host/SNI = `host`, no redirects (5a `pinned-connect.ts` is the pattern). This hook does not exist yet: OPEN QUESTION below.
- Tenant deletion (7d): call `TenantShredService.shredTenant(orgId, orgId, actorId)` after its own confirmation and grace period.
- First-data hook: call `ResidencyService.lockRegion(orgId)` in the ingest path that stores an org's first snapshot/upload.
- 7a: use `TenantKeyService.encrypt(orgId, 'mfa_secret' | 'idp_client_secret', value, rowId)`; table/column names in `sensitive-columns.ts` are marked TODO(verify) against 0031.

## 7. Web menu links (Settings > Security; page owners: 7e/3e, 7b has no web files)
`/settings/security/encryption` (GET /v1/org/encryption), `/settings/ai/keys` (byok-keys), `/settings/ai/endpoints` (llm-endpoints), `/settings/data-residency` (residency). Copy requirements: show "Development key provider, not production-grade" when `kekProvider === 'local-dev'`; show "Recorded, not yet enforced" when `enforcement === 'recorded_only'`; never show a stored key, prefix or last-4; self-hosted page says quality and data handling are the customer's responsibility; "AI-generated" labelling is unchanged.

## 8. CI
Add the 7b specs to the api jest run (no DB needed: in-memory store and fakes). An integration test against Postgres should cover the 0032 triggers: shredded row immutable, no insert after shred, one active key, locked region immutable, RLS cross-org read returns zero rows. Not written (cannot run here).

## 9. IMPLEMENTED_MODULES / MODULE_CHECKS
None (7b adds no audit module or check).

## 10. main.ts and route notes
- Request logging and any body-capturing middleware MUST NOT log request bodies for `POST /v1/org/byok-keys` (contains the key once).
- All new routes are literals under `/v1/org/*`; no ordering constraint. Existing global CSRF applies to POST/PUT. Error statuses used: 400, 403 (`wrong_region`), 404, 409; no 5xx allowlist needed beyond 3a's `ai_disabled` 503.
- `ResidencyGuard` (after `SessionGuard`) is available but applied to nothing yet: the integrator adds it to data routes only when switching on enforcement.

## 11. Gate and flag behaviour
- FEATURE_AI_ENABLED=false: byok-keys and llm-endpoints routes answer 503 `ai_disabled` before session or DB work. `/org/encryption` and `/org/residency` stay available.
- Residency enforcement off by default; the DTO says `recorded_only`.
- Rotation job off by default.
- Written tests (not run): envelope/AAD, rotation keeps old data readable, wrong-org fails, shredded unreadable, no resurrection after shred, KEK re-wrap without touching data, SSRF guard and allowlist, DNS rebinding at use time, BYOK never echoed, residency lock and enforcement.

## 12. Legally sensitive
- Shredding does not remove data from pre-existing backups on a shared KEK (doc section 5). Deletion and privacy text must state the backup retention period, not instant erasure.
- Data-residency wording: until enforcement is on and storage/queue call sites use the router, do not promise that data stays in a region. LLM providers add their own processing location.
- Customer-supplied keys and self-hosted endpoints: the customer is responsible for provider terms and for what their endpoint does with code snippets. Needs a line in the DPA/terms (owner/legal).
- Customer endpoints can be internal hosts only via the operator allowlist: the operator accepts the SSRF risk for each entry.

## 13. Open questions
1. MFA seeds: `users` is global. Per-org key does not fit a user-scoped secret. Bind to primary org, or add a platform-level key for user-scoped secrets (doc section 6)?
2. KMS vendor and mode: shared KEK (simple, old backups stay unwrappable) or per-tenant KMS keys (shredding covers backups; one key per org costs money and adds KMS quota risk)?
3. 3a hook for per-org self-hosted endpoints (section 6). Without it the endpoint config is stored and validated but not used by the gateway.
4. Per-tenant KMS mode and the rotation job: `orgsNeedingRewrap` compares against a probe key id, so in per_tenant mode it keeps listing every org (each has its own key id) and `rewrapOrg` then skips them. Correct but wasteful; needs a per-mode discovery query once the vendor is chosen.
5. DEK retirement scan (nothing automated retires a `decrypt_only` DEK).
6. Which regions are offered, and whether a second cell is planned. Until then keep `record_only`.
7. Allowlist ownership: who at the operator approves a `LLM_SELF_HOSTED_ALLOWLIST` entry, and is it logged?
8. Nil-UUID system actor is passed to `withTenant` for job and gateway paths (same as 3a's `LLM_SYSTEM_USER_ID`); confirm no RLS policy elsewhere requires a real user row.
