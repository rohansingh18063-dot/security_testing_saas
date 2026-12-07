import { base32Decode, base32Encode, constantTimeEqual, hotp, otpauthUri, totp, verifyTotp } from './totp';

// RFC 6238 appendix B, SHA-1 secret is the ASCII string '12345678901234567890'.
const SECRET = Buffer.from('12345678901234567890', 'ascii');

const VECTORS: [number, string][] = [
  [59, '94287082'],
  [1111111109, '07081804'],
  [1111111111, '14050471'],
  [1234567890, '89005924'],
  [2000000000, '69279037'],
  [20000000000, '65353130'],
];

describe('totp (RFC 6238, SHA-1)', () => {
  it.each(VECTORS)('8-digit vector at t=%i is %s', (t, expected) => {
    expect(totp(SECRET, t * 1000, 8)).toBe(expected);
  });

  it.each(VECTORS)('6-digit code at t=%i is the last 6 digits of %s', (t, expected) => {
    expect(totp(SECRET, t * 1000)).toBe(expected.slice(-6));
  });

  it('matches the RFC 4226 HOTP vectors for counters 0 and 1', () => {
    expect(hotp(SECRET, 0)).toBe('755224');
    expect(hotp(SECRET, 1)).toBe('287082');
  });
});

describe('verifyTotp', () => {
  const now = 1111111111 * 1000;
  const stepNow = Math.floor(now / 30000);

  it('returns the matched step for the current code', () => {
    expect(verifyTotp(SECRET, '050471', now)).toBe(stepNow);
  });

  it('accepts one step either side and reports that step', () => {
    expect(verifyTotp(SECRET, hotp(SECRET, stepNow - 1), now)).toBe(stepNow - 1);
    expect(verifyTotp(SECRET, hotp(SECRET, stepNow + 1), now)).toBe(stepNow + 1);
  });

  it('rejects two steps away, wrong codes and malformed input', () => {
    expect(verifyTotp(SECRET, hotp(SECRET, stepNow - 2), now)).toBeNull();
    expect(verifyTotp(SECRET, hotp(SECRET, stepNow + 2), now)).toBeNull();
    expect(verifyTotp(SECRET, '000000', now)).toBeNull();
    expect(verifyTotp(SECRET, '12345', now)).toBeNull();
    expect(verifyTotp(SECRET, '05047a', now)).toBeNull();
    expect(verifyTotp(SECRET, ' 050471', now)).toBeNull();
  });
});

describe('base32', () => {
  it('matches the RFC 4648 test vectors (unpadded)', () => {
    const cases: [string, string][] = [
      ['', ''],
      ['f', 'MY'],
      ['fo', 'MZXQ'],
      ['foo', 'MZXW6'],
      ['foob', 'MZXW6YQ'],
      ['fooba', 'MZXW6YTB'],
      ['foobar', 'MZXW6YTBOI'],
    ];
    for (const [plain, enc] of cases) {
      expect(base32Encode(Buffer.from(plain))).toBe(enc);
      expect(base32Decode(enc).toString()).toBe(plain);
    }
  });

  it('round-trips random bytes and tolerates case, spaces and padding on decode', () => {
    const buf = Buffer.from('0123456789abcdef0123', 'hex');
    const enc = base32Encode(buf);
    expect(base32Decode(enc).equals(buf)).toBe(true);
    expect(base32Decode(enc.toLowerCase().replace(/(.{4})/g, '$1 ') + '===').equals(buf)).toBe(true);
  });

  it('rejects characters outside the alphabet', () => {
    expect(() => base32Decode('MZXW1')).toThrow();
  });
});

describe('constantTimeEqual', () => {
  it('compares equal and unequal strings, including different lengths', () => {
    expect(constantTimeEqual('123456', '123456')).toBe(true);
    expect(constantTimeEqual('123456', '123457')).toBe(false);
    expect(constantTimeEqual('123456', '12345')).toBe(false);
  });
});

describe('otpauthUri', () => {
  it('builds a Key URI with the encoded label and parameters', () => {
    const uri = otpauthUri('Audit SaaS', 'a+b@example.com', 'JBSWY3DPEHPK3PXP');
    expect(uri.startsWith('otpauth://totp/Audit%20SaaS:a%2Bb%40example.com?')).toBe(true);
    const q = new URL(uri).searchParams;
    expect(q.get('secret')).toBe('JBSWY3DPEHPK3PXP');
    expect(q.get('issuer')).toBe('Audit SaaS');
    expect(q.get('digits')).toBe('6');
    expect(q.get('period')).toBe('30');
    expect(q.get('algorithm')).toBe('SHA1');
  });
});
