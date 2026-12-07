import { createHmac, createSign, generateKeyPairSync, KeyObject, sign as cryptoSign } from 'node:crypto';
import { emailFromClaims, verifyIdToken, type Jwks } from './jwt-verify';
import { SsoError } from './sso-error';

// ID token validation. Keys are generated per run (test-only, never reused). Written, not run.

const ISS = 'https://idp.example.test';
const CLIENT = 'fake-client-id';
const NONCE = 'n'.repeat(43);
const NOW = 1_800_000_000_000;
const nowS = Math.floor(NOW / 1000);

const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
const rsaWeak = generateKeyPairSync('rsa', { modulusLength: 1024 });
const ec = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const ecOther = generateKeyPairSync('ec', { namedCurve: 'secp384r1' });

const jwk = (k: KeyObject, kid: string, extra: Record<string, unknown> = {}) => ({ ...(k.export({ format: 'jwk' }) as object), kid, use: 'sig', ...extra });
const JWKS: Jwks = { keys: [jwk(rsa.publicKey, 'rsa1'), jwk(ec.publicKey, 'ec1')] };

const b64u = (o: unknown) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
const goodClaims = () => ({ iss: ISS, sub: 'user-1', aud: CLIENT, exp: nowS + 300, iat: nowS - 5, nonce: NONCE, email: 'A@Example.com', email_verified: true });

function rs256(claims: object, header: object = { alg: 'RS256', kid: 'rsa1' }, key: KeyObject = rsa.privateKey) {
  const data = `${b64u(header)}.${b64u(claims)}`;
  const s = createSign('sha256').update(data).sign(key).toString('base64url');
  return `${data}.${s}`;
}
function es256(claims: object, header: object = { alg: 'ES256', kid: 'ec1' }) {
  const data = `${b64u(header)}.${b64u(claims)}`;
  const s = cryptoSign('sha256', Buffer.from(data), { key: ec.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  return `${data}.${s}`;
}

const opts = (over: Partial<Parameters<typeof verifyIdToken>[1]> = {}) => ({ jwks: JWKS, issuer: ISS, clientId: CLIENT, expectedNonce: NONCE, now: NOW, ...over });
const fails = (token: string, o = opts(), code = 'id_token_invalid', detail?: string) => {
  try {
    verifyIdToken(token, o);
  } catch (e) {
    expect(e).toBeInstanceOf(SsoError);
    expect((e as SsoError).code).toBe(code);
    if (detail) expect((e as SsoError).detail).toBe(detail);
    return;
  }
  throw new Error('expected verification to fail');
};

describe('verifyIdToken: valid tokens', () => {
  it('accepts RS256 and returns the claims', () => {
    expect(verifyIdToken(rs256(goodClaims()), opts()).sub).toBe('user-1');
  });
  it('accepts ES256 (raw r||s signature)', () => {
    expect(verifyIdToken(es256(goodClaims()), opts()).sub).toBe('user-1');
  });
  it('accepts aud as an array when azp equals the client id', () => {
    const t = rs256({ ...goodClaims(), aud: [CLIENT, 'other'], azp: CLIENT });
    expect(verifyIdToken(t, opts()).sub).toBe('user-1');
  });
  it('tolerates small clock skew on exp and iat', () => {
    expect(() => verifyIdToken(rs256({ ...goodClaims(), exp: nowS - 30, iat: nowS + 30 }), opts())).not.toThrow();
  });
});

describe('verifyIdToken: algorithm attacks', () => {
  it('rejects alg none', () => {
    const t = `${b64u({ alg: 'none' })}.${b64u(goodClaims())}.`;
    fails(t, opts(), 'id_token_invalid', 'alg');
  });
  it('rejects HS256 even when signed with the public key as the HMAC secret', () => {
    const header = { alg: 'HS256', kid: 'rsa1' };
    const data = `${b64u(header)}.${b64u(goodClaims())}`;
    const pub = rsa.publicKey.export({ type: 'spki', format: 'pem' });
    const sig = createHmac('sha256', pub).update(data).digest('base64url');
    fails(`${data}.${sig}`, opts(), 'id_token_invalid', 'alg');
  });
  it('rejects RS384, PS256 and any other algorithm', () => {
    for (const alg of ['RS384', 'PS256', 'ES512', 'EdDSA']) {
      fails(rs256(goodClaims(), { alg, kid: 'rsa1' }), opts(), 'id_token_invalid', 'alg');
    }
  });
  it('rejects a header with crit', () => {
    fails(rs256(goodClaims(), { alg: 'RS256', kid: 'rsa1', crit: ['x'], x: 1 }), opts(), 'id_token_invalid', 'crit');
  });
  it('an RS256 token cannot be verified with an EC key, and vice versa (kty must match alg)', () => {
    fails(rs256(goodClaims(), { alg: 'RS256', kid: 'ec1' }), opts(), 'id_token_invalid', 'no_matching_key');
    fails(es256(goodClaims(), { alg: 'ES256', kid: 'rsa1' }), opts(), 'id_token_invalid', 'no_matching_key');
  });
});

describe('verifyIdToken: key selection and signature', () => {
  it('rejects an unknown kid (and does not try other keys)', () => {
    fails(rs256(goodClaims(), { alg: 'RS256', kid: 'nope' }), opts(), 'id_token_invalid', 'no_matching_key');
  });
  it('no kid is accepted only when exactly one candidate key exists', () => {
    const one: Jwks = { keys: [jwk(rsa.publicKey, 'a')] };
    expect(() => verifyIdToken(rs256(goodClaims(), { alg: 'RS256' }), opts({ jwks: one }))).not.toThrow();
    const two: Jwks = { keys: [jwk(rsa.publicKey, 'a'), jwk(generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey, 'b')] };
    fails(rs256(goodClaims(), { alg: 'RS256' }), opts({ jwks: two }), 'id_token_invalid', 'no_matching_key');
  });
  it('rejects a token signed by a different key with the same kid', () => {
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
    fails(rs256(goodClaims(), { alg: 'RS256', kid: 'rsa1' }, other.privateKey), opts(), 'id_token_invalid', 'signature');
  });
  it('rejects a tampered payload', () => {
    const [h, , s] = rs256(goodClaims()).split('.');
    const forged = `${h}.${b64u({ ...goodClaims(), email: 'victim@example.com' })}.${s}`;
    fails(forged, opts(), 'id_token_invalid', 'signature');
  });
  it('rejects RSA keys under 2048 bits', () => {
    const jw: Jwks = { keys: [jwk(rsaWeak.publicKey, 'weak')] };
    fails(rs256(goodClaims(), { alg: 'RS256', kid: 'weak' }, rsaWeak.privateKey), opts({ jwks: jw }), 'id_token_invalid', 'weak_rsa');
  });
  it('rejects an EC key on the wrong curve', () => {
    const jw: Jwks = { keys: [jwk(ecOther.publicKey, 'e384')] };
    fails(es256(goodClaims(), { alg: 'ES256', kid: 'e384' }), opts({ jwks: jw }), 'id_token_invalid', 'curve');
  });
  it('rejects a key whose declared alg differs from the header alg', () => {
    const jw: Jwks = { keys: [jwk(rsa.publicKey, 'rsa1', { alg: 'RS512' })] };
    fails(rs256(goodClaims()), opts({ jwks: jw }), 'id_token_invalid', 'key_alg');
  });
  it('rejects a key marked for encryption (use=enc)', () => {
    const jw: Jwks = { keys: [jwk(rsa.publicKey, 'rsa1', { use: 'enc' })] };
    fails(rs256(goodClaims()), opts({ jwks: jw }), 'id_token_invalid', 'no_matching_key');
  });
  it('rejects malformed tokens without throwing anything but SsoError', () => {
    for (const t of ['', 'a.b', 'a.b.c.d', '!!!.@@@.###', `${b64u('[]')}.${b64u('{}')}.AAAA`, 'x'.repeat(20_000)]) {
      fails(t);
    }
  });
});

describe('verifyIdToken: claims', () => {
  it('rejects wrong issuer (exact match, no normalisation)', () => {
    fails(rs256({ ...goodClaims(), iss: `${ISS}/` }), opts(), 'id_token_invalid', 'iss');
    fails(rs256({ ...goodClaims(), iss: 'https://evil.example.test' }), opts(), 'id_token_invalid', 'iss');
  });
  it('rejects a token for another audience', () => {
    fails(rs256({ ...goodClaims(), aud: 'someone-else' }), opts(), 'id_token_invalid', 'aud');
    fails(rs256({ ...goodClaims(), aud: [] }), opts(), 'id_token_invalid', 'aud');
  });
  it('rejects multi-audience tokens without a matching azp', () => {
    fails(rs256({ ...goodClaims(), aud: [CLIENT, 'other'] }), opts(), 'id_token_invalid', 'azp');
    fails(rs256({ ...goodClaims(), aud: [CLIENT, 'other'], azp: 'other' }), opts(), 'id_token_invalid', 'azp');
  });
  it('rejects expired tokens beyond the skew', () => {
    fails(rs256({ ...goodClaims(), exp: nowS - 120 }), opts(), 'id_token_invalid', 'expired');
  });
  it('rejects a missing or non-numeric exp', () => {
    const { exp: _e, ...noExp } = goodClaims();
    fails(rs256(noExp), opts(), 'id_token_invalid', 'expired');
    fails(rs256({ ...goodClaims(), exp: '9999999999' }), opts(), 'id_token_invalid', 'expired');
  });
  it('rejects iat far in the future and nbf in the future', () => {
    fails(rs256({ ...goodClaims(), iat: nowS + 600 }), opts(), 'id_token_invalid', 'iat');
    fails(rs256({ ...goodClaims(), nbf: nowS + 600 }), opts(), 'id_token_invalid', 'nbf');
  });
  it('rejects a nonce mismatch and a missing nonce with the nonce code', () => {
    fails(rs256({ ...goodClaims(), nonce: 'x'.repeat(43) }), opts(), 'nonce_mismatch');
    const { nonce: _n, ...noNonce } = goodClaims();
    fails(rs256(noNonce), opts(), 'nonce_mismatch');
  });
  it('rejects an empty or oversized subject', () => {
    fails(rs256({ ...goodClaims(), sub: '' }), opts(), 'id_token_invalid', 'sub');
    fails(rs256({ ...goodClaims(), sub: 's'.repeat(256) }), opts(), 'id_token_invalid', 'sub');
  });
});

describe('emailFromClaims', () => {
  const base = { iss: ISS, sub: 's', aud: CLIENT, exp: 1 };
  const codeOf = (fn: () => unknown): string | undefined => {
    try {
      fn();
    } catch (e) {
      return e instanceof SsoError ? e.code : 'other';
    }
    return undefined;
  };
  it('lower-cases a verified email', () => {
    expect(emailFromClaims({ ...base, email: 'A@Example.COM', email_verified: true }).email).toBe('a@example.com');
  });
  it('refuses a missing email', () => {
    expect(codeOf(() => emailFromClaims({ ...base }))).toBe('email_missing');
  });
  it('refuses email_verified false, missing, and the STRING "true"', () => {
    for (const v of [false, undefined, 'true', 1]) {
      expect(codeOf(() => emailFromClaims({ ...base, email: 'a@example.com', email_verified: v as never }))).toBe('email_not_verified');
    }
  });
});
