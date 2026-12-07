# D-2026-43: Tenant keys, BYOK and data residency (Phase 7b)

Status: Proposed - owner to confirm

```
Decision ID: D-2026-43
Date: 2026-12-02
Decision:
  1. Envelope encryption: per-tenant data keys (DEKs) wrapped by a KEK. Dev and test use a public FAKE local KEK (`KEY_PROVIDER=local-dev`, only when NODE_ENV is development or test); production requires `KEY_PROVIDER=cloud-kms`, `KMS_KEY_ID` and `DEPLOYMENT_REGION`, and refuses to boot otherwise. Migration 0032.
  2. BYOK LLM keys and self-hosted model endpoints are stored write-only (never shown, logged or sent to a model). Endpoints are checked with the live-target IP policy and an operator allowlist (LLM_SELF_HOSTED_ALLOWLIST). The gateway does not yet use per-org endpoints (C22).
  3. Residency is `record_only` (RESIDENCY_ENFORCEMENT): the region is recorded, not enforced. The product must not promise region residency until a second cell exists and routes use the router. Rotation job CRYPTO_ROTATION_JOB_ENABLED is off.
  4. Crypto-shredding does not remove data from older backups under a shared KEK; deletion text must say so.
Options considered: Shared KEK (simple; old backups stay unwrappable) vs per-tenant KMS keys (shredding covers backups; cost and quota risk). MFA seeds are user-scoped and do not fit a per-org key.
Evidence (links to docs/spikes/reports): docs/phase37/notes/7b-keys-byok-residency.md, ENV-ADDITIONS.md; docs/key-management.md; plan C22. No KMS adapter exists.
Decided by: not yet (owner to confirm; builder proposal written during the Phase 3-7 merge)
Consequences / docs to update: Choose a KMS vendor before production. Update docs/04, docs/05 and docs/key-management.md. The nil-UUID system actor passed to withTenant must not be required to match a real user row by any policy.
Open decisions:
  - KMS vendor and mode (shared vs per-tenant).
  - MFA seed key: bind to primary org or add a platform key?
  - Regions offered; second cell planned?
  - Who approves a LLM_SELF_HOSTED_ALLOWLIST entry, and is it logged?
  - Per-mode discovery query for the rotation job; DEK retirement scan.
  - Keys, Sign-in security and Notifications web pages show 'unavailable' parts; no customer route for key rotate or destroy.
Review date: at the next gate review, and before any flag in this area is turned on in a real environment
```
