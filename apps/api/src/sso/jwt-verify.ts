import { createPublicKey, verify as cryptoVerify, KeyObject } from 'node:crypto';
import { ID_TOKEN_ALGS, type IdTokenAlg } from '@audit/shared';
import { SsoError } from './sso-error';

/**
 * OIDC ID token validation using node:crypto only (no JWT library, so no library-default pitfalls).
 * TODO(pin on first install): evaluate `jose` (pin an exact version) as a replacement; if adopted, keep this
 * file's tests, they assert behaviour not implementation.
 *
 * What is checked, in this order (OIDC Core 3.1.3.7):
 *  - structure: exactly 3 base64url parts, JSON header and payload;
 *  - alg is on the allowlist (RS256, ES256). 'none', HS* and everything else are refused BEFORE any key use,
 *    which closes the classic "HMAC with the public key" and "alg none" attacks;
 *  - the signing key is chosen by `kid` from the org's JWKS only, must be of the right type, RSA >= 2048 bits;
 *  - signature verifies;
 *  - iss equals the configured issuer exactly; aud contains our client id (and azp equals it when aud has
 *    several values); exp, nbf, iat within a small skew; nonce equals the one bound to this login attempt;
 *  - sub is a non-empty string; email_verified is the JSON boolean true (a string "true" is refused: some
 *    IdPs send it, and treating a string as verified is exactly the kind of leniency that gets exploited).
 */

export type Jwk = {
  kty?: string;
  kid?: string;
  use?: string;
  alg?: string;
  key_ops?: string[];
  [k: string]: unknown;
};
export type Jwks = { keys: Jwk[] };

export type IdTokenClaims = {
  iss: string;
  sub: string;
  aud: string | string[];
  exp: number;
  iat?: number;
  nbf?: number;
  nonce?: string;
  azp?: string;
  email?: string;
  email_verified?: boolean;
  amr?: unknown;
  [k: string]: unknown;
};

export type VerifyOptions = {
  jwks: Jwks;
  issuer: string;
  clientId: string;
  /** The nonce stored for this login attempt. */
  expectedNonce: string;
  /** Epoch milliseconds. */
  now: number;
  /** Seconds of tolerated clock difference. */
  skewSeconds?: number;
};

const b64uToBuf = (s: string): Buffer => {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new SsoError('id_token_invalid', 'b64');
  return Buffer.from(s, 'base64url');
};

function parseJson(buf: Buffer): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(buf.toString('utf8'));
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error('not object');
    return v as Record<string, unknown>;
  } catch {
    throw new SsoError('id_token_invalid', 'json');
  }
}

/** Selects the verification key. Never falls back to "try every key" when a kid is present but unknown. */
function pickKey(jwks: Jwks, alg: IdTokenAlg, kid: string | undefined): KeyObject {
  const kty = alg === 'RS256' ? 'RSA' : 'EC';
  const candidates = jwks.keys.filter((k) => k.kty === kty && (k.use === undefined || k.use === 'sig'));
  let jwk: Jwk | undefined;
  if (kid !== undefined) jwk = candidates.find((k) => k.kid === kid);
  // No kid in the header is tolerated only when the set is unambiguous.
  else if (candidates.length === 1) jwk = candidates[0];
  if (!jwk) throw new SsoError('id_token_invalid', 'no_matching_key');
  if (jwk.alg !== undefined && jwk.alg !== alg) throw new SsoError('id_token_invalid', 'key_alg');
  let key: KeyObject;
  try {
    key = createPublicKey({ key: jwk as never, format: 'jwk' });
  } catch {
    throw new SsoError('id_token_invalid', 'bad_jwk');
  }
  if (alg === 'RS256') {
    const bits = key.asymmetricKeyDetails?.modulusLength ?? 0;
    if (bits < 2048) throw new SsoError('id_token_invalid', 'weak_rsa');
  } else if (key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
    throw new SsoError('id_token_invalid', 'curve');
  }
  return key;
}

export function verifyIdToken(token: string, o: VerifyOptions): IdTokenClaims {
  if (typeof token !== 'string' || token.length > 16_384) throw new SsoError('id_token_invalid', 'size');
  const parts = token.split('.');
  if (parts.length !== 3) throw new SsoError('id_token_invalid', 'parts');
  const [h, p, s] = parts as [string, string, string];

  const header = parseJson(b64uToBuf(h));
  const alg = header.alg;
  if (typeof alg !== 'string' || !(ID_TOKEN_ALGS as readonly string[]).includes(alg)) {
    throw new SsoError('id_token_invalid', 'alg');
  }
  // 'crit' extensions are not understood, so per RFC 7515 the token must be rejected.
  if (header.crit !== undefined) throw new SsoError('id_token_invalid', 'crit');
  const kid = typeof header.kid === 'string' ? header.kid : undefined;
  const key = pickKey(o.jwks, alg as IdTokenAlg, kid);

  const data = Buffer.from(`${h}.${p}`, 'ascii');
  const sig = b64uToBuf(s);
  let ok = false;
  try {
    ok =
      alg === 'RS256'
        ? cryptoVerify('sha256', data, key, sig)
        : // JWS ES256 signatures are raw r||s (IEEE P1363), not DER.
          cryptoVerify('sha256', data, { key, dsaEncoding: 'ieee-p1363' }, sig);
  } catch {
    ok = false;
  }
  if (!ok) throw new SsoError('id_token_invalid', 'signature');

  const c = parseJson(b64uToBuf(p)) as IdTokenClaims;
  const skew = o.skewSeconds ?? 60;
  const nowS = Math.floor(o.now / 1000);

  if (c.iss !== o.issuer) throw new SsoError('id_token_invalid', 'iss');
  const aud = c.aud;
  const auds = typeof aud === 'string' ? [aud] : Array.isArray(aud) && aud.every((a) => typeof a === 'string') ? aud : null;
  if (!auds || !auds.includes(o.clientId)) throw new SsoError('id_token_invalid', 'aud');
  if (auds.length > 1 && c.azp !== o.clientId) throw new SsoError('id_token_invalid', 'azp');
  if (c.azp !== undefined && c.azp !== o.clientId) throw new SsoError('id_token_invalid', 'azp');

  if (typeof c.exp !== 'number' || !Number.isFinite(c.exp) || c.exp + skew <= nowS) {
    throw new SsoError('id_token_invalid', 'expired');
  }
  if (c.iat !== undefined && (typeof c.iat !== 'number' || c.iat - skew > nowS)) throw new SsoError('id_token_invalid', 'iat');
  if (c.nbf !== undefined && (typeof c.nbf !== 'number' || c.nbf - skew > nowS)) throw new SsoError('id_token_invalid', 'nbf');

  // Nonce binds the token to THIS login attempt (replay of a token captured elsewhere fails here).
  if (typeof c.nonce !== 'string' || !constantTimeStringEqual(c.nonce, o.expectedNonce)) {
    throw new SsoError('nonce_mismatch');
  }
  if (typeof c.sub !== 'string' || c.sub.length === 0 || c.sub.length > 255) throw new SsoError('id_token_invalid', 'sub');
  return c;
}

function constantTimeStringEqual(a: string, b: string): boolean {
  // Lengths are not secret (both are 43-char tokens); compare every char regardless of early mismatch.
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Email facts extracted from verified claims. Throws the failure the login page should show. */
export function emailFromClaims(c: IdTokenClaims): { email: string } {
  if (typeof c.email !== 'string' || c.email.length === 0 || c.email.length > 254) throw new SsoError('email_missing');
  if (c.email_verified !== true) throw new SsoError('email_not_verified');
  return { email: c.email.trim().toLowerCase() };
}
