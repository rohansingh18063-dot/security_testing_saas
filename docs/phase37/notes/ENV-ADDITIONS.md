# ENV additions: boot behaviour for the Phase 1/2 stack

Goal: after merging phase37, an existing dev stack (`NODE_ENV=development`, current `.env`) must still boot with NO new variables.

## 7b (crypto-keys, residency)
| Name | Dev/test (`NODE_ENV` = development or test) | Production |
|---|---|---|
| `DEPLOYMENT_REGION` | optional, defaults to `dev` (`residency.config.ts`) | REQUIRED (boot fails naming the variable) |
| `LOCAL_KEK_KEYS` | optional, defaults to a public FAKE key `1:<32 ASCII zeros, base64>` (`DEV_FAKE_KEK`); data encrypted with it is not secret | not allowed at all (`KEY_PROVIDER=local-dev` is refused); set `KEY_PROVIDER=cloud-kms` + `KMS_KEY_ID` |
| `KEY_PROVIDER` | `local-dev` | `cloud-kms` |

The defaults apply only when `NODE_ENV` is exactly `development` or `test`. If `NODE_ENV` is unset the loaders stay strict (the schema default of `development` is applied by ConfigModule, which loads `.env` first; `.env.example` sets it).
To use your own values, put these in `.env` (fake examples):
```
DEPLOYMENT_REGION=eu
LOCAL_KEK_KEYS=1:MDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDA=
```
(The previously documented example in 7b was 29 bytes and would have been rejected; it is corrected.)
Env schema additions for `env.schema.ts` can all be `z.string().optional()`; the module loaders validate.

## Other new variables (all optional with safe defaults)
`FEATURE_REMEDIATION_WRITE_ENABLED` (default `false`), `FEATURE_AI_ENABLED` (default off), see each builder note and `.env.example` additions in INTEGRATION-PLAN.md.
