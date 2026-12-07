// WRITTEN, NOT RUN. All secrets below are obviously fake.
import { describe, expect, it } from 'vitest';
import type { NormalizedFinding } from '@audit/shared';
import { countByRule, isTestPath, maskSnippet, normalizeT2Finding, ruleIdOf } from './evidence.js';

const base = (over: Partial<NormalizedFinding> = {}): NormalizedFinding => ({
  scanner: 'semgrep',
  scannerVersion: '1.95.0',
  ruleId: 'rules.auth.js-auth-jwt.t2-auth-jwt-alg-none',
  moduleId: '01',
  title: 'raw title',
  severity: 'high',
  confidence: 'likely',
  file: 'src/jwt.ts',
  line: 4,
  endLine: 4,
  cwe: ['CWE-347'],
  evidence: { snippet: 'jwt.verify(t, k, { algorithms: ["none"] })', masked: false },
  raw: { extra: { metadata: { title: 'JWT verification accepts unsigned tokens (algorithm "none")', hypothesis: false } } },
  ...over,
});

describe('ruleIdOf / isTestPath', () => {
  it('keeps the last dotted segment', () => {
    expect(ruleIdOf('rules.auth.js-auth-jwt.t2-auth-jwt-alg-none')).toBe('t2-auth-jwt-alg-none');
    expect(ruleIdOf('t2-x')).toBe('t2-x');
  });
  it('recognises test paths', () => {
    for (const p of ['src/a.test.ts', 'src/a.spec.js', 'src/__tests__/a.ts', 'tests/helpers.py', 'pkg/test_models.py', 'pkg/models_test.py', 'conftest.py', 'e2e/login.ts', 'a\\b\\tests\\c.js']) {
      expect(isTestPath(p), p).toBe(true);
    }
    for (const p of ['src/latest.ts', 'src/contest/entry.ts', 'src/attest.py']) expect(isTestPath(p), p).toBe(false);
  });
});

describe('maskSnippet', () => {
  it('redacts credential-shaped text and caps length', () => {
    const fakeKey = 'sk-FAKEFAKEFAKEFAKEFAKE0000';
    const fakeJwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmYWtlIn0.FAKESIGNATURE';
    const s = maskSnippet(`const k = "${fakeKey}"; auth = "Bearer ABCDEFGHIJKLMNOPQRST"; t = '${fakeJwt}'; password = "hunter2-fake"`);
    expect(s).not.toContain(fakeKey);
    expect(s).not.toContain(fakeJwt);
    expect(s).not.toContain('hunter2-fake');
    expect(s).not.toContain('ABCDEFGHIJKLMNOPQRST');
    expect(maskSnippet('x'.repeat(1000)).length).toBeLessThanOrEqual(203);
  });
  it('collapses whitespace and control characters', () => {
    expect(maskSnippet('a\n\n  b\u0000c')).toBe('a b c');
  });
});

describe('normalizeT2Finding', () => {
  it('sets module, rule id and the rule title; masks evidence; drops raw', () => {
    const f = normalizeT2Finding(base(), { moduleId: '02', keepTestPaths: false })!;
    expect(f.moduleId).toBe('02');
    expect(f.ruleId).toBe('t2-auth-jwt-alg-none');
    expect(f.title).toContain('unsigned tokens');
    expect(f.evidence?.masked).toBe(true);
    expect(f).not.toHaveProperty('raw');
  });
  it('drops the snippet for CWE-532 / CWE-798', () => {
    for (const cwe of ['CWE-532', 'CWE-798']) {
      expect(normalizeT2Finding(base({ cwe: [cwe] }), { moduleId: '11', keepTestPaths: false })!.evidence).toBeUndefined();
    }
  });
  it('never emits confirmed confidence', () => {
    expect(normalizeT2Finding(base({ confidence: 'confirmed' }), { moduleId: '02', keepTestPaths: false })!.confidence).toBe('likely');
  });
  it('caps hypotheses at low / potential', () => {
    const f = normalizeT2Finding(
      base({ severity: 'critical', confidence: 'likely', raw: { extra: { metadata: { title: 'Possible: x', hypothesis: true } } } }),
      { moduleId: '02', keepTestPaths: false },
    )!;
    expect(f.severity).toBe('low');
    expect(f.confidence).toBe('potential');
  });
  it('does not raise the severity of an info-level hypothesis', () => {
    const f = normalizeT2Finding(base({ severity: 'info', raw: { extra: { metadata: { hypothesis: true } } } }), { moduleId: '02', keepTestPaths: false })!;
    expect(f.severity).toBe('info');
  });
  it('ignores non-t2 rules and test paths (unless kept)', () => {
    expect(normalizeT2Finding(base({ ruleId: 'rules.js-ts.js-code-injection-eval' }), { moduleId: '02', keepTestPaths: false })).toBeNull();
    expect(normalizeT2Finding(base({ file: 'src/a.test.ts' }), { moduleId: '02', keepTestPaths: false })).toBeNull();
    expect(normalizeT2Finding(base({ file: 'src/a.test.ts' }), { moduleId: '12', keepTestPaths: true })).not.toBeNull();
  });
  it('strips control characters from title and path', () => {
    const f = normalizeT2Finding(base({ file: 'src/a\u0000b.ts', raw: { extra: { metadata: { title: 'bad\u001btitle' } } } }), { moduleId: '02', keepTestPaths: false })!;
    expect(f.file).toBe('src/a b.ts');
    expect(f.title).toBe('bad title');
  });
});

describe('countByRule', () => {
  it('counts by rule id only', () => {
    expect(countByRule([base({ ruleId: 'a' }), base({ ruleId: 'a' }), base({ ruleId: 'b' })])).toEqual({ a: 2, b: 1 });
  });
});
