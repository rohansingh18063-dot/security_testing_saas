import { containsLikelySecret } from '@audit/shared';
import { MAX_REDACTION_SCAN_CHARS, createRedactor, redactParts, redactText } from './redactor';
import { fakeAwsKey, fakeGithubToken } from '../testing/fixtures';

// All secret-shaped strings are fake and assembled at runtime.
const pem = ['-----BEGIN RSA PRIVATE KEY-----', 'MIIBOgIBAAJBAKj34GkxFhD90vcNLYLInFEX6Ppy1tPf9Cnzj4p4WGeKLs1Pt8Qu', '-----END RSA PRIVATE KEY-----'].join('\n');
const jwt = 'eyJhbGciOiJI' + '.eyJzdWIiOiIxMjM0' + '.SflKxwRJSMeKKF2QT4fw';

describe('redactText: secrets', () => {
  it.each([
    ['aws key', `key=${fakeAwsKey()} end`, fakeAwsKey()],
    ['github token', `t ${fakeGithubToken()}`, fakeGithubToken()],
    ['pem block', `before\n${pem}\nafter`, 'MIIBOgIBAAJB'],
    ['jwt', `auth ${jwt}`, jwt],
    ['openai style key', 'k sk-' + 'ant-api03-' + 'Zx9Qw8Er7Ty6Ui5Op4As3', 'Zx9Qw8Er7Ty6Ui5Op4As3'],
    ['url credentials', 'postgres://admin:hunter2pass@db.example.invalid:5432/app', 'hunter2pass'],
    ['bearer header', 'Authorization: Bearer abcDEF123456789xyz', 'abcDEF123456789xyz'],
    ['assignment', 'const password = "correct-horse-battery";', 'correct-horse-battery'],
    ['env style', 'API_KEY=zxcvbnm98765', 'zxcvbnm98765'],
  ])('removes %s and the result passes the Phase 1 detector', (_n, input, secret) => {
    const r = redactText(input);
    expect(r.blocked).toBe(false);
    expect(r.text).not.toContain(secret);
    expect(r.redactedCount).toBeGreaterThan(0);
    expect(containsLikelySecret(r.text)).toBe(false);
    expect(r.text).toMatch(/<SECRET:[a-z_]+#\d+>/);
  });

  it('keeps benign assignments such as type names and environment lookups', () => {
    const r = redactText('password: string;\nconst token = process.env.API_TOKEN;');
    expect(r.text).toContain('password: string');
    expect(r.text).toContain('process.env.API_TOKEN');
    expect(r.redactedCount).toBe(0);
  });

  it('numbers placeholders per kind and consistently across parts', () => {
    const r = redactParts([`a ${fakeAwsKey()}`, `b ${fakeAwsKey().replace('IOSF', 'IOSG')}`]);
    expect(r.parts[0]).toContain('<SECRET:aws_access_key#1>');
    expect(r.parts[1]).toContain('<SECRET:aws_access_key#2>');
    expect(r.redactedCount).toBe(2);
  });

  it('removes zero-width characters used to split a token', () => {
    const split = fakeAwsKey().slice(0, 6) + '​' + fakeAwsKey().slice(6);
    const r = redactText(split);
    expect(r.text).not.toContain('IOSFODNN7');
    expect(r.text).not.toMatch(/[​-‏]/);
  });
});

describe('redactText: PII', () => {
  it('replaces email, phone, ssn and ip', () => {
    const r = redactText('mail jane.doe@example.invalid phone +1 415 555 0132 ssn 123-45-6789 ip 203.0.113.7');
    expect(r.text).toContain('<PII:email#1>');
    expect(r.text).toContain('<PII:phone#1>');
    expect(r.text).toContain('<PII:us_ssn#1>');
    expect(r.text).toContain('<PII:ip_address#1>');
    expect(r.text).not.toContain('example.invalid');
  });

  it('replaces a card number only when it passes the Luhn check', () => {
    const ok = redactText('card 4111 1111 1111 1111 ok');
    expect(ok.text).toContain('<PII:payment_card#1>');
    const notCard = redactText('id 1234 5678 9012 3456 end');
    expect(notCard.text).not.toContain('payment_card');
  });

  it('does not treat a bare timestamp as a phone number', () => {
    expect(redactText('ts 1700000000000').redactedCount).toBe(0);
  });
});

describe('redactText: ids and blocking', () => {
  it('aliases UUIDs reversibly (they are identifiers, not secrets) and restores only ids from the request', () => {
    const id = '5f1c2d3e-aaaa-4bbb-8ccc-0123456789ab';
    const r = createRedactor();
    const res = r.redact(`finding ${id}`);
    expect(res.blocked).toBe(false);
    expect(res.text).toBe('finding <ID#1>');
    expect(res.redactedCount).toBe(0);
    const inputAliases = r.idAliasCount();
    // The model answers with the alias plus an alias it invented.
    expect(r.restoreIds('see <ID#1> and <ID#9>', inputAliases)).toBe(`see ${id} and <ID#9>`);
  });

  it('blocks (and returns no text) when the input is too large to scan', () => {
    const r = redactText('x'.repeat(MAX_REDACTION_SCAN_CHARS + 1));
    expect(r.blocked).toBe(true);
    expect(r.blockedReason).toBe('too_large');
    expect(r.text).toBe('');
  });

  it('blocks the whole set when one part is blocked', () => {
    const r = redactParts(['fine', 'y'.repeat(MAX_REDACTION_SCAN_CHARS + 1)]);
    expect(r.blocked).toBe(true);
    expect(r.parts).toEqual([]);
  });

  it('stays fast on hostile long runs (no catastrophic backtracking)', () => {
    const t0 = Date.now();
    redactText('a'.repeat(200_000) + ' ' + 'password'.repeat(20_000));
    expect(Date.now() - t0).toBeLessThan(3_000);
  });

  it('leaves ordinary code and prose intact', () => {
    const text = 'function add(a, b) { return a + b; } // adds two numbers';
    const r = redactText(text);
    expect(r.text).toBe(text);
    expect(r.redactedCount).toBe(0);
  });
});
