import type { KeyPurpose } from '@audit/shared';

/**
 * MIGRATION PLAN as data (no live code is edited by 7b). Each entry is a column that must hold an envelope from
 * TenantKeyService instead of plaintext/legacy encryption. docs/key-management.md section 6 explains the rollout.
 *
 * `recordIdColumn` is the row id bound into the AAD (so a value cannot be moved between rows).
 * Table and column names marked TODO(verify) belong to builder 7a (migration 0031) and were not final when this was written:
 * the integrator must confirm them against 0031 before running the backfill.
 */
export interface SensitiveColumn {
  table: string;
  /** Column that holds (or will hold) the 'ek1.' envelope. */
  column: string;
  recordIdColumn: string;
  purpose: KeyPurpose;
  owner: '7a' | '7b' | 'phase1';
  state: 'envelope_native' | 'needs_backfill' | 'needs_design';
  note: string;
}

export const SENSITIVE_COLUMNS: readonly SensitiveColumn[] = [
  {
    table: 'tenant_secrets',
    column: 'envelope',
    recordIdColumn: 'id',
    purpose: 'byok_llm_key',
    owner: '7b',
    state: 'envelope_native',
    note: 'Written as an envelope from day one (this module). Nothing to migrate.',
  },
  {
    table: 'user_mfa_factors', // TODO(verify): name chosen by 7a in 0031
    column: 'secret_encrypted', // TODO(verify)
    recordIdColumn: 'id',
    purpose: 'mfa_secret',
    owner: '7a',
    state: 'needs_backfill',
    note:
      'TOTP seeds. users is a GLOBAL table (no org), so a per-ORG key does not fit: either bind the seed to the user\'s ' +
      'primary org, or use a platform-level key for user-scoped secrets. Open decision, see docs/key-management.md section 6.',
  },
  {
    table: 'org_sso_connections', // TODO(verify): name chosen by 7a in 0031
    column: 'client_secret_encrypted', // TODO(verify)
    recordIdColumn: 'id',
    purpose: 'idp_client_secret',
    owner: '7a',
    state: 'needs_backfill',
    note: 'OIDC client secret. Org-scoped, fits the per-tenant key directly. SAML signing keys, if stored, belong here too.',
  },
  {
    table: 'github_installations', // existing live table (0016)
    column: '(none today)',
    recordIdColumn: 'id',
    purpose: 'idp_client_secret',
    owner: 'phase1',
    state: 'needs_design',
    note:
      'The GitHub App private key and webhook secret are env/secret-manager values, not DB columns, so there is nothing to ' +
      'encrypt here. Listed so a reviewer sees it was considered. Installation tokens are short-lived and never stored.',
  },
  {
    table: 'org_llm_endpoints',
    column: 'api_key_ref',
    recordIdColumn: 'id',
    purpose: 'llm_endpoint_key',
    owner: '7b',
    state: 'envelope_native',
    note: 'Holds only a REFERENCE (ref:...) to a tenant_secrets row, never a key. Listed for completeness.',
  },
];
