import { decryptSecret, deriveKey, encryptSecret, parseMasterKey } from '../auth/mfa/crypto';

/**
 * Encryption of IdP client secrets and of the per-login-attempt secrets (PKCE verifier + nonce).
 * Reuses the AES-256-GCM helpers of the MFA module (iv | ciphertext | tag, AAD binds the ciphertext to its owner)
 * with its OWN master key (SSO_ENCRYPTION_KEY, 32 random bytes, base64) and HKDF subkeys under distinct labels,
 * so a leak of the MFA key does not expose IdP secrets and vice versa.
 *
 * Phase 7b (per-tenant keys / BYOK) will wrap or replace the master key; the stored blob format stays the same,
 * so migrating means re-encrypting rows, not changing columns.
 */
export const KEY_INFO_CLIENT_SECRET = 'audit-saas/sso/client-secret/v1';
export const KEY_INFO_LOGIN_STATE = 'audit-saas/sso/login-state/v1';

export function ssoMasterKey(b64: string | undefined | null): Buffer {
  try {
    return parseMasterKey(b64);
  } catch {
    // The generic parser names MFA_ENCRYPTION_KEY; say the right variable.
    throw new Error('SSO_ENCRYPTION_KEY is not set or is not 32 bytes of base64');
  }
}

/** AAD = org id: a secret copied to another organisation's row fails authentication. */
export function sealClientSecret(master: Buffer, orgId: string, secret: string): Buffer {
  return encryptSecret(Buffer.from(secret, 'utf8'), deriveKey(master, KEY_INFO_CLIENT_SECRET), orgId);
}
export function openClientSecret(master: Buffer, orgId: string, blob: Buffer): string {
  return decryptSecret(blob, deriveKey(master, KEY_INFO_CLIENT_SECRET), orgId).toString('utf8');
}

/**
 * `binding` is a random value ALSO handed to the browser in an HttpOnly cookie at start. The callback must present
 * the same value, which ties the callback to the browser that started the login (stops login CSRF, where an
 * attacker feeds a victim's browser the attacker's own code+state).
 */
export type LoginSecrets = { codeVerifier: string; nonce: string; binding: string };

/** AAD = hex of the state hash: the blob is only openable by the row it was written for. */
export function sealLoginSecrets(master: Buffer, stateHash: Buffer, s: LoginSecrets): Buffer {
  return encryptSecret(Buffer.from(JSON.stringify(s), 'utf8'), deriveKey(master, KEY_INFO_LOGIN_STATE), stateHash.toString('hex'));
}
export function openLoginSecrets(master: Buffer, stateHash: Buffer, blob: Buffer): LoginSecrets {
  const raw = decryptSecret(blob, deriveKey(master, KEY_INFO_LOGIN_STATE), stateHash.toString('hex')).toString('utf8');
  const v = JSON.parse(raw) as Partial<LoginSecrets>;
  if (typeof v.codeVerifier !== 'string' || typeof v.nonce !== 'string' || typeof v.binding !== 'string') {
    throw new Error('login secrets malformed');
  }
  return { codeVerifier: v.codeVerifier, nonce: v.nonce, binding: v.binding };
}
