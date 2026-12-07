import { createHash, randomBytes } from 'node:crypto';

/** RFC 7636 PKCE (S256 only) and the opaque random values used for state and nonce. */

/** 32 random bytes, base64url (43 chars, 256 bits). Used for state, nonce and the PKCE verifier. */
export function randomUrlToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/** code_challenge = BASE64URL(SHA256(ASCII(code_verifier))). The 'plain' method is never used. */
export function s256Challenge(verifier: string): string {
  return createHash('sha256').update(verifier, 'ascii').digest('base64url');
}

/** SHA-256 digest used as the stored key of a login state (the raw state value is never stored). */
export function hashState(state: string): Buffer {
  return createHash('sha256').update(state, 'utf8').digest();
}

/** Shape check before touching the database: exactly what randomUrlToken() produces. */
export function looksLikeState(v: unknown): v is string {
  return typeof v === 'string' && /^[A-Za-z0-9_-]{43}$/.test(v);
}
