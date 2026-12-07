import { describe, expect, it } from 'vitest';
import {
  BaselineRequestSchema,
  PathGlobSchema,
  SuppressionListQuerySchema,
  suppressionExpiryProblem,
  suppressionMatches,
  MAX_PATH_GLOB_LENGTH,
  SuppressionCreateRequestSchema,
  isValidPathGlob,
  matchPathGlob,
  pathGlobProblem,
  suppressionStatus,
} from './suppressions-api.js';

const PROJECT = '33333333-3333-4333-8333-333333333333';
const FP = 'a'.repeat(64);
const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

describe('pathGlob validation', () => {
  it.each(['src/**', '**/*.test.ts', 'app/(auth)/[id]/page.tsx', '*.md', 'a b/c.ts'])('accepts %s', (g) => {
    expect(isValidPathGlob(g)).toBe(true);
  });
  it.each([
    ['', 'empty'],
    ['../etc/passwd', 'parent'],
    ['src/../x', 'parent'],
    ['/abs/path', 'absolute'],
    ['a//b', 'double slash'],
    ['a/***/b', 'three stars'],
    ['a\\b', 'backslash'],
    ['a?b', 'question mark'],
    ['{a,b}/x', 'braces'],
    ['src/\u0000x', 'control char'],
    ['src/é.ts', 'non-ascii'],
    ['x'.repeat(MAX_PATH_GLOB_LENGTH + 1), 'too long'],
  ])('rejects %j (%s)', (g) => {
    expect(isValidPathGlob(g)).toBe(false);
    expect(pathGlobProblem(g)).toEqual(expect.any(String));
  });
  it('never echoes the glob in its message', () => {
    expect(pathGlobProblem('../secret-folder')).not.toContain('secret-folder');
  });
});

describe('matchPathGlob', () => {
  it('"*" stays inside one folder', () => {
    expect(matchPathGlob('src/*.ts', 'src/a.ts')).toBe(true);
    expect(matchPathGlob('src/*.ts', 'src/deep/a.ts')).toBe(false);
  });
  it('"**" crosses folders', () => {
    expect(matchPathGlob('src/**', 'src/a/b/c.ts')).toBe(true);
    expect(matchPathGlob('src/**/c.ts', 'src/a/b/c.ts')).toBe(true);
    expect(matchPathGlob('src/**', 'lib/a.ts')).toBe(false);
  });
  it('"**/" may match zero folders', () => {
    expect(matchPathGlob('**/x.ts', 'x.ts')).toBe(true);
    expect(matchPathGlob('**/x.ts', 'a/b/x.ts')).toBe(true);
    expect(matchPathGlob('**/x.ts', 'a/ax.ts')).toBe(false);
  });
  it('is a whole-path, case-sensitive match', () => {
    expect(matchPathGlob('a.ts', 'src/a.ts')).toBe(false);
    expect(matchPathGlob('A.ts', 'a.ts')).toBe(false);
  });
  it('treats brackets and parentheses literally', () => {
    expect(matchPathGlob('app/[id]/page.tsx', 'app/[id]/page.tsx')).toBe(true);
    expect(matchPathGlob('app/[id]/page.tsx', 'app/i/page.tsx')).toBe(false);
  });
  it('invalid globs and over-long or empty paths never match', () => {
    expect(matchPathGlob('../**', '../a')).toBe(false);
    expect(matchPathGlob('**', 'a'.repeat(600))).toBe(false);
    expect(matchPathGlob('**', '')).toBe(false);
  });
  it('stays fast on adversarial input (no catastrophic backtracking)', () => {
    const glob = '*a*a*a*a*a*a*a*a*a*a*a*a*b';
    const t = Date.now();
    expect(matchPathGlob(glob, 'a'.repeat(400))).toBe(false);
    expect(Date.now() - t).toBeLessThan(500);
  });
});

describe('suppressionStatus', () => {
  const now = Date.parse('2026-06-01T00:00:00Z');
  it('null expiry is active; past and equal times are expired; future is active', () => {
    expect(suppressionStatus(null, now)).toBe('active');
    expect(suppressionStatus('2026-05-31T00:00:00Z', now)).toBe('expired');
    expect(suppressionStatus('2026-06-01T00:00:00Z', now)).toBe('expired');
    expect(suppressionStatus('2026-06-02T00:00:00Z', now)).toBe('active');
  });
  it('an unparseable date counts as expired (safe direction)', () => {
    expect(suppressionStatus('not a date', now)).toBe('expired');
  });
});

describe('SuppressionCreateRequestSchema', () => {
  const finding = { scope: 'finding', projectId: PROJECT, fingerprint: FP, reason: 'Accepted until the library is replaced' };
  const rule = {
    scope: 'rule_in_path',
    projectId: PROJECT,
    ruleId: 'js-sql-injection-concat',
    pathGlob: 'tests/**',
    reason: 'Test fixtures only, no real queries',
    expiresAt: future(30),
  };
  it('accepts a finding suppression with or without expiry', () => {
    expect(SuppressionCreateRequestSchema.safeParse(finding).success).toBe(true);
    expect(SuppressionCreateRequestSchema.safeParse({ ...finding, expiresAt: future(5) }).success).toBe(true);
  });
  it('accepts a finding suppression by findingId alone', () => {
    const r = SuppressionCreateRequestSchema.safeParse({
      scope: 'finding',
      findingId: '44444444-4444-4444-8444-444444444444',
      reason: 'Accepted until the library is replaced',
    });
    expect(r.success).toBe(true);
  });
  it('requires exactly one of fingerprint / findingId, and projectId with a fingerprint', () => {
    expect(SuppressionCreateRequestSchema.safeParse({ ...finding, findingId: '44444444-4444-4444-8444-444444444444' }).success).toBe(false);
    const { fingerprint: _f, ...none } = finding;
    expect(SuppressionCreateRequestSchema.safeParse(none).success).toBe(false);
    const { projectId: _p, ...noProject } = finding;
    expect(SuppressionCreateRequestSchema.safeParse(noProject).success).toBe(false);
  });
  it('rejects a reason shorter than 10 characters (after trimming) or with control characters', () => {
    expect(SuppressionCreateRequestSchema.safeParse({ ...finding, reason: '   short   ' }).success).toBe(false);
    expect(SuppressionCreateRequestSchema.safeParse({ ...finding, reason: 'long enough\u0000 text' }).success).toBe(false);
  });
  it('rule_in_path requires rule, glob and an expiry, and caps the expiry at one year', () => {
    expect(SuppressionCreateRequestSchema.safeParse(rule).success).toBe(true);
    const { expiresAt: _e, ...noExpiry } = rule;
    expect(SuppressionCreateRequestSchema.safeParse(noExpiry).success).toBe(false);
    expect(SuppressionCreateRequestSchema.safeParse({ ...rule, expiresAt: future(400) }).success).toBe(false);
    expect(SuppressionCreateRequestSchema.safeParse({ ...rule, pathGlob: '../x' }).success).toBe(false);
    const { ruleId: _r, ...noRule } = rule;
    expect(SuppressionCreateRequestSchema.safeParse(noRule).success).toBe(false);
  });
  it('rejects past expiry, unknown fields and mixed-scope fields', () => {
    expect(SuppressionCreateRequestSchema.safeParse({ ...finding, expiresAt: '2020-01-01T00:00:00Z' }).success).toBe(false);
    expect(SuppressionCreateRequestSchema.safeParse({ ...finding, createdBy: 'x' }).success).toBe(false);
    expect(SuppressionCreateRequestSchema.safeParse({ ...finding, ruleId: 'x' }).success).toBe(false);
    expect(SuppressionCreateRequestSchema.safeParse({ ...rule, fingerprint: FP }).success).toBe(false);
  });
  it('error messages never contain the submitted values', () => {
    const r = SuppressionCreateRequestSchema.safeParse({ ...rule, pathGlob: '../hostile-value' });
    expect(r.success).toBe(false);
    if (!r.success) expect(JSON.stringify(r.error.issues)).not.toContain('hostile-value');
  });
});

describe('BaselineRequestSchema', () => {
  const ok = { auditId: '55555555-5555-4555-8555-555555555555', reason: 'Baseline of the first audit' };
  it('accepts the contract shape and optional expectedCount', () => {
    expect(BaselineRequestSchema.safeParse(ok).success).toBe(true);
    expect(BaselineRequestSchema.safeParse({ ...ok, expectedCount: 12 }).success).toBe(true);
  });
  it('requires a UUID and a reason of 10+ characters', () => {
    expect(BaselineRequestSchema.safeParse({ ...ok, auditId: 'nope' }).success).toBe(false);
    expect(BaselineRequestSchema.safeParse({ ...ok, reason: 'too short' }).success).toBe(false);
    expect(BaselineRequestSchema.safeParse({ ...ok, extra: 1 }).success).toBe(false);
  });
});

describe('suppressionExpiryProblem', () => {
  const now = Date.parse('2026-06-01T00:00:00Z');
  const iso = (days: number) => new Date(now + days * 86_400_000).toISOString();
  it('finding scope: expiry optional, but never in the past', () => {
    expect(suppressionExpiryProblem('finding', undefined, now)).toBeNull();
    expect(suppressionExpiryProblem('finding', iso(1), now)).toBeNull();
    expect(suppressionExpiryProblem('finding', iso(-1), now)).toMatch(/future/);
    expect(suppressionExpiryProblem('finding', 'nonsense', now)).toMatch(/valid date/);
  });
  it('rule_in_path: expiry required and at most 365 days away', () => {
    expect(suppressionExpiryProblem('rule_in_path', undefined, now)).toMatch(/required/);
    expect(suppressionExpiryProblem('rule_in_path', iso(365), now)).toBeNull();
    expect(suppressionExpiryProblem('rule_in_path', iso(366), now)).toMatch(/365 days/);
  });
});

describe('suppressionMatches', () => {
  const now = Date.parse('2026-06-01T00:00:00Z');
  const f = { fingerprint: FP, ruleId: 'r1', filePath: 'src/a.ts' };
  const fs = { scope: 'finding' as const, fingerprint: FP, ruleId: null, pathGlob: null, expiresAt: null };
  const rs = { scope: 'rule_in_path' as const, fingerprint: null, ruleId: 'r1', pathGlob: 'src/**', expiresAt: '2026-12-01T00:00:00Z' };
  it('matches by fingerprint or by rule + glob', () => {
    expect(suppressionMatches(fs, f, now)).toBe(true);
    expect(suppressionMatches(rs, f, now)).toBe(true);
    expect(suppressionMatches({ ...fs, fingerprint: 'b'.repeat(64) }, f, now)).toBe(false);
    expect(suppressionMatches({ ...rs, ruleId: 'r2' }, f, now)).toBe(false);
    expect(suppressionMatches(rs, { ...f, filePath: 'lib/a.ts' }, now)).toBe(false);
  });
  it('an expired suppression never matches; a path rule cannot claim a finding without a file', () => {
    expect(suppressionMatches({ ...fs, expiresAt: '2026-05-01T00:00:00Z' }, f, now)).toBe(false);
    expect(suppressionMatches(rs, { ...f, filePath: null }, now)).toBe(false);
  });
});

describe('PathGlobSchema / SuppressionListQuerySchema', () => {
  it('validates globs with the same rules and the optional project filter', () => {
    expect(PathGlobSchema.safeParse('src/**').success).toBe(true);
    expect(PathGlobSchema.safeParse('../x').success).toBe(false);
    expect(SuppressionListQuerySchema.safeParse({}).success).toBe(true);
    expect(SuppressionListQuerySchema.safeParse({ projectId: 'x' }).success).toBe(false);
  });
});
