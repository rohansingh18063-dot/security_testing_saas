import { describe, expect, it } from 'vitest';
import { MASK_FIXED, buildMaskedSnippet, containsLikelySecret, isMaskedSnippet, scrubText } from './mask.js';

// All tokens below are obviously fake / documentation examples.
const FAKE_GHP = 'ghp_' + 'a1'.repeat(18);
const FAKE_JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ0ZXN0In0.c2lnbmF0dXJlZmFrZQ';
const PEM = '-----BEGIN RSA PRIVATE KEY-----';

describe('buildMaskedSnippet', () => {
  it('takes the prefix from the rule id only', () => {
    expect(buildMaskedSnippet('aws-access-token')).toBe('AKIA' + MASK_FIXED);
    expect(buildMaskedSnippet('github-pat')).toBe('ghp_' + MASK_FIXED);
  });
  it('unknown rule gives the bare mask', () => {
    expect(buildMaskedSnippet('some-unknown-rule')).toBe(MASK_FIXED);
    expect(buildMaskedSnippet('constructor')).toBe(MASK_FIXED);
  });
  it('always produces a valid mask', () => {
    for (const r of ['aws-access-token', 'stripe-access-token', 'nope']) {
      expect(isMaskedSnippet(buildMaskedSnippet(r))).toBe(true);
    }
  });
});

describe('isMaskedSnippet', () => {
  it('accepts valid masks', () => {
    expect(isMaskedSnippet('AKIA************')).toBe(true);
    expect(isMaskedSnippet('************')).toBe(true);
  });
  it('rejects everything else', () => {
    for (const v of ['AKIA1234****', '', '*************', 'ghp_ab************', 'x', null, undefined, 12]) {
      expect(isMaskedSnippet(v)).toBe(false);
    }
  });
});

describe('containsLikelySecret', () => {
  it('detects real-shaped fake tokens', () => {
    expect(containsLikelySecret('AKIAIOSFODNN7EXAMPLE')).toBe(true);
    expect(containsLikelySecret(FAKE_GHP)).toBe(true);
    expect(containsLikelySecret(PEM)).toBe(true);
    expect(containsLikelySecret(FAKE_JWT)).toBe(true);
    expect(containsLikelySecret('key is ' + 'sk_test_' + 'ab12'.repeat(5))).toBe(true);
  });
  it('ignores ordinary text', () => {
    expect(containsLikelySecret('Hardcoded password in configuration')).toBe(false);
    expect(containsLikelySecret('src/lib/auth.ts')).toBe(false);
    expect(containsLikelySecret('aws-access-token')).toBe(false);
    expect(containsLikelySecret('')).toBe(false);
  });
});

describe('scrubText', () => {
  it('never returns the original token', () => {
    for (const t of ['AKIAIOSFODNN7EXAMPLE', FAKE_GHP, PEM, FAKE_JWT]) {
      const out = scrubText(`found ${t} in file`);
      expect(out).not.toContain(t);
      expect(out).toContain(MASK_FIXED);
    }
  });
  it('leaves ordinary text untouched', () => {
    expect(scrubText('src/lib/auth.ts')).toBe('src/lib/auth.ts');
  });
});
