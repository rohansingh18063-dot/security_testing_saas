# Key management, BYOK and data residency (Phase 7b)

Status: BUILT, NOT RUN. Nothing here has been executed, type-checked or tested. Files: `apps/api/src/crypto-keys/**`, `apps/api/src/residency/**`, migration `0032_tenant_keys_residency_byok.sql`, `packages/shared/src/crypto-keys.ts`.

## 1. What this protects, and what it does not

Protects: small, high-value secrets stored in the database (customer BYOK LLM keys now; MFA seeds and IdP client secrets after the migration plan in section 6). A database dump, a stolen backup of the database alone, or a SQL-injection read of a column yields envelopes that are useless without the KEK.

Does not protect:
- A running API process (it holds decrypted DEKs for up to `CRYPTO_DEK_CACHE_TTL_SECONDS` and plaintext keys briefly while calling a provider).
- Anyone who can read the KEK. With `KEY_PROVIDER=local-dev` that is anyone who can read the process environment. **local-dev is a development provider and is refused when `NODE_ENV=production`.**
- Bulk data. The nonce policy (section 3) is only safe for a small number of values per key. Do not encrypt reports, uploads or findings with this module.

## 2. Key hierarchy

```
KEK (KMS key, or local-dev env key)          lives outside the database
  wraps ->  DEK per tenant, per version      tenant_data_keys.wrapped_dek (bytea, only ever wrapped)
              encrypts ->  value envelope    'ek1.<dekVersion>.<nonce>.<ciphertext>.<tag>' in the customer column
```

- Algorithm: AES-256-GCM through `node:crypto`, 16-byte tag, 12-byte nonce.
- **AAD** (authenticated, not secret) on a value: `audit-envelope/v1 | org | purpose | dek version | record id`. A ciphertext moved to another org, another column (purpose) or another row fails the tag check. On a DEK wrap: `audit-kek-wrap/v1 | org | dek version`, so a wrapped DEK copied into another org's row cannot be unwrapped.
- Any failure (wrong key, wrong AAD, tampering) returns the same `decrypt_failed`, so a caller learns nothing about which part mismatched.
- The org id always comes from the session or the worker token, never from a request body.
- Keys are created lazily on the first encrypt for an org. `tenant_data_keys` has at most one `active` row per org (partial unique index) and versions increase by one (trigger).

## 3. Nonce policy (be honest about the bound)

Nonces are 96 random bits from the OS CSPRNG, drawn fresh for every encryption. Random 96-bit nonces stay safe only while the number of messages under ONE key is far below 2^32 (NIST SP 800-38D). The bound is enforced by **policy**, not by a counter:
- this module holds a handful of values per org (a few keys and secrets), many orders of magnitude below the bound;
- active DEKs are rotated after `CRYPTO_DEK_MAX_AGE_DAYS` (default 90) by the rotation job.

If a later feature wants to encrypt thousands of values per org, it needs a counter-based nonce or a per-object key. That is a design change, not a config change.

## 4. Rotation

Two rotations, kept apart (`KeyRotationService`):

| | KEK rotation | DEK rotation |
|---|---|---|
| What changes | which KEK wraps each DEK | which DEK encrypts new values |
| Customer data touched | **none** (no column is read or rewritten) | none at rotation time; old values re-encrypted lazily |
| Trigger | operator adds a KEK version and makes it current | job: active DEK older than `CRYPTO_DEK_MAX_AGE_DAYS`; or an operator call on suspected compromise |
| Old material | old KEK version stays loaded until `orgsNeedingRewrap` returns nothing, then can be removed | old DEK becomes `decrypt_only`, still readable |
| Concurrency | compare-and-set on `(kek_id, kek_version)` | compare-and-set on the active version |

Rules the code enforces:
- Re-wrap and rotation are idempotent. A second run does nothing. Two API replicas running the job cannot double-rotate (the loser's UPDATE matches 0 rows).
- One failing org never stops the batch; the log line has the org id and an error code only.
- A removed old KEK version fails closed (`kek_unavailable`); nothing guesses or falls back.

**Retiring an old DEK version is NOT automated.** Proving "no ciphertext references version N" needs a scan of every encrypted column (`SENSITIVE_COLUMNS` lists them). Until that scan exists, `decrypt_only` versions are kept. This is safe (they are still wrapped) but it means a compromised old DEK stays valuable. Run the lazy re-encryption (`TenantKeyService.reencrypt`, `isStale`) over the columns in section 6 before retiring.

Scheduling: the in-process `KeyRotationJob` is OFF unless `CRYPTO_ROTATION_JOB_ENABLED=true`. Alternative: leave it off and run `KeyRotationService.runOnce()` from a CronJob or CLI. Discovery uses two `SECURITY DEFINER` functions that return org ids only.

## 5. Crypto-shredding on tenant deletion

`TenantShredService.shredTenant(orgId, confirmOrgId, actorId)`, internal only (no HTTP route):
1. Database: every key version becomes `shredded` with `wrapped_dek = NULL` (terminal; a trigger refuses any later change and refuses creating a new key for that org), and the org's `tenant_secrets` rows are deleted.
2. This process evicts its cached DEKs at once. Other replicas stop within `CRYPTO_DEK_CACHE_TTL_SECONDS` (default 300). Set it to 0 if shredding must be instant everywhere (every decrypt then costs a DB read plus a KEK call).
3. With `KMS_KEY_MODE=per_tenant`, the org's own KMS key is scheduled for destruction.
4. An append-only `tenant_key_events` row records it (it has no FK to the org, so it survives the org's deletion).

**Limit that the customer-facing text must respect:** backups and replicas taken before the shred still contain the wrapped DEK. With a **shared KEK** those copies stay unwrappable until the backup expires or the KEK is destroyed. Only per-tenant KMS keys make old backups useless immediately. Never tell a customer "your data is instantly unrecoverable from backups" on the shared-KEK setup. State the backup retention period instead.

## 6. Applying this to existing sensitive columns (MIGRATION PLAN, no live code edited)

The data is in `SENSITIVE_COLUMNS` (`crypto-keys/sensitive-columns.ts`).

| Column | Owner | Today | Plan |
|---|---|---|---|
| `tenant_secrets.envelope` (BYOK LLM keys) | 7b | envelope from day one | nothing to migrate |
| MFA TOTP seed (7a, 0031; name TODO verify) | 7a | designed by 7a | see decision below |
| IdP/OIDC client secret (7a, 0031; name TODO verify) | 7a | designed by 7a | write as envelope from the first release |
| `org_llm_endpoints.api_key_ref` | 7b | a reference only | nothing to encrypt |
| GitHub App private key / webhook secret | Phase 2 | env or secret manager, not a column | out of scope; listed so it is visibly considered |

Rollout for any column that already holds plaintext or an older encryption:
1. **Expand**: add a nullable `<col>_envelope` column. New writes go through `TenantKeyService.encrypt(orgId, purpose, value, rowId)` into it and stop writing the old column.
2. **Backfill job** (batches, per org, resumable): read old value, `encrypt`, write envelope, verify by `decrypt` round-trip, then null the old column. Never log values; log counts and org ids.
3. **Read path**: prefer the envelope, fall back to the old column until the backfill is verified complete.
4. **Contract**: drop the old column and the fallback in a later migration.
Each step is its own deploy so a rollback never strands data.

**Open decision (MFA seeds):** `users` is a global table (no org), so a per-org DEK does not fit a user-scoped secret. Options: (a) bind the seed to the user's primary org, which breaks when the user changes org; (b) a separate platform-level key for user-scoped secrets, wrapped by the same KEK with a fixed pseudo-org id. Owner/7a must choose. The `KeyPurpose` already separates `mfa_secret`.

## 7. BYOK LLM keys and self-hosted endpoints

BYOK key storage (`ByokSecretsService`):
- Accepted once on `POST /v1/org/byok-keys` (owner only, CSRF-protected, behind `FEATURE_AI_ENABLED`), encrypted at once with the row id bound into the AAD.
- Never returned: list/get show reference, provider, status and dates only. No prefix, no last-4, no fingerprint.
- The only plaintext path is `byokKey(orgId, ref)`, called by the LLM gateway through the 3a key-resolver interface (`ApiKeyResolver.byokKey`, same signature). It returns `null` (gateway fails closed) for a missing, revoked or shredded key or a failed authentication; the reason is logged as a code.
- Revoking clears the ciphertext. Replacing a key is the customer's own rotation.
- The key is never sent to an LLM and never appears in `llm_calls`, `audit_log` or error text. The request logger must not log bodies for this route.

Self-hosted endpoint config (`LlmEndpointService`, `llm-endpoint.guard.ts`):
- Same rules as live scanning (5a `ip-policy.ts` is reused): https, no credentials/query/fragment, DNS names only, no internal-looking names, every resolved address must be public global unicast. Port must be 443 or 1024+.
- **Explicit operator allowlist** `LLM_SELF_HOSTED_ALLOWLIST` for private hosts. Only the platform operator can set it; an org owner cannot widen it. A hostname entry allows that exact host to resolve privately. An IP/CIDR entry applies only to IP-literal URLs: a hostname is never allowed into a private range just because the range is listed (otherwise any tenant could point a DNS name at the operator's internal server).
- Cloud metadata, link-local, multicast and unspecified addresses are refused even when allowlisted.
- The check runs on save and again before every use (`resolveForUse`) because DNS can change after saving. The HTTP client must connect to the returned pinned address with Host/SNI set to the host and follow no redirects (same contract as 5a's pinned connect).
- Saving never sends a request to the endpoint.

Hosted-model quality and data handling for a self-hosted endpoint are the customer's responsibility; the UI must say so and must not describe a self-hosted model as "as accurate as" a hosted one.

## 8. Data residency

Model: each deployment is a **cell** (API + workers + database + object store + queue) in one region. An org has one region, recorded in `org_residency`.

- Org chooses a region (`PUT /v1/org/residency`) until the first customer data is stored. `ResidencyService.lockRegion(orgId)` then freezes it (DB trigger). After that only an operator-run data migration (migrator role) can change it.
- No row = the org never chose = the deployment default, shown as such.
- **Enforcement is OFF by default (`RESIDENCY_ENFORCEMENT=record_only`)** and the UI says so: "recorded, not yet enforced". Turn it on only when a second cell exists and a router sends each org to its own cell; otherwise an org that picks another region is locked out of the only cell. While record_only, the product must not claim that data stays in a region.

### Enforcement guard design
1. **Session routes**: `ResidencyGuard` after `SessionGuard` on every route that reads or writes customer data. Refuses with 403 `wrong_region` when the org's region differs from `DEPLOYMENT_REGION`. Not applied to login, health, or the residency page itself.
2. **Internal/worker routes**: call `ResidencyService.assertServedHere(orgId)` right after the worker token is verified and the org id is read from the job.
3. **Storage**: replace direct bucket names with `bucketForRegion(cfg, region)`; no fallback bucket exists (a missing mapping throws). Call sites to change (existing live code, integrator): `apps/api/src/storage/storage.service.ts` (put/get of reports and uploads), `apps/api/src/ingest/**`, report writers.
4. **Queues**: producers use `queueNameForRegion(cfg, base, region)`. `cell` mode leaves names unchanged (each cell has its own Redis). `suffix` mode appends `.region` for a shared Redis, and then workers must subscribe only to their own region's names.
5. **LLM**: a provider call sends customer code snippets to a vendor. Residency of the provider endpoint is a separate fact: the `standard` tier does not give regional guarantees unless the provider config says so. Do not claim regional processing for AI features from this module alone.
6. **Backups, logs, metrics, support access**: not covered by the DB column. Each needs the same region (7d owns support access and compliance evidence).
7. Cross-region org move: operator runbook (export, import into the target cell, switch router entry, crypto-shred the source), not an app feature.

## 9. Threats considered

| Threat | Mitigation |
|---|---|
| DB dump or SQL read | values and DEKs are ciphertext; KEK is outside the DB |
| Cross-tenant swap of ciphertext or wrapped DEK | AAD binds org (and purpose, version, row id) |
| Replay of an old DEK version | version in the AAD; header not trusted |
| Rollback of a shredded key by the app role | terminal state trigger; no UPDATE out of `shredded`; no INSERT of a new key for a shredded org |
| Key or secret in logs | errors and logs carry codes and ids only; config errors name the variable, never a value |
| SSRF through a customer LLM URL | section 7 guard; re-checked per use; allowlist is operator-only |
| Silent downgrade to plaintext | missing/invalid KEK config stops application start; `local-dev` refused in production; unwired KMS client fails every call |
| Prompt injection reaching a key | keys are never part of any prompt; the gateway receives them only inside the adapter call |

## 10. Open questions (owner / integrator)
See `integration/7b-keys-byok-residency.md`.
