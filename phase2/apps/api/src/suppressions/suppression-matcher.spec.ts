import { pickSuppression, type ActiveSuppression } from './suppression-matcher';

const FP = 'a'.repeat(64);
const sup = (over: Partial<ActiveSuppression>): ActiveSuppression => ({
  id: '00000000-0000-4000-8000-000000000001',
  scope: 'finding',
  fingerprint: null,
  rule_id: null,
  path_glob: null,
  reason: 'a reason of enough length',
  expires_at: null,
  created_at: new Date('2026-01-01T00:00:00Z'),
  ...over,
});
const finding = (over: Record<string, unknown> = {}) => ({ fingerprint: FP, rule_id: 'rule-x', file_path: 'src/a.ts', ...over }) as never;

describe('pickSuppression', () => {
  it('matches a finding suppression by fingerprint only', () => {
    const s = sup({ fingerprint: FP });
    expect(pickSuppression(finding(), [s])).toBe(s);
    expect(pickSuppression(finding({ fingerprint: 'b'.repeat(64) }), [s])).toBeNull();
  });

  it('matches a rule_in_path suppression by rule id and glob', () => {
    const s = sup({ scope: 'rule_in_path', rule_id: 'rule-x', path_glob: 'src/**' });
    expect(pickSuppression(finding(), [s])).toBe(s);
    expect(pickSuppression(finding({ rule_id: 'rule-y' }), [s])).toBeNull();
    expect(pickSuppression(finding({ file_path: 'lib/a.ts' }), [s])).toBeNull();
  });

  it('a finding without a file path can only be matched by fingerprint', () => {
    const rule = sup({ scope: 'rule_in_path', rule_id: 'rule-x', path_glob: '**' });
    expect(pickSuppression(finding({ file_path: null }), [rule])).toBeNull();
    const fp = sup({ id: '00000000-0000-4000-8000-000000000002', fingerprint: FP });
    expect(pickSuppression(finding({ file_path: null }), [rule, fp])).toBe(fp);
  });

  it('prefers the exact finding decision over a path rule, regardless of row order', () => {
    const rule = sup({ id: '00000000-0000-4000-8000-0000000000aa', scope: 'rule_in_path', rule_id: 'rule-x', path_glob: '**', created_at: new Date('2025-01-01') });
    const exact = sup({ id: '00000000-0000-4000-8000-0000000000bb', fingerprint: FP });
    expect(pickSuppression(finding(), [rule, exact])).toBe(exact);
    expect(pickSuppression(finding(), [exact, rule])).toBe(exact);
  });

  it('among equals the oldest wins, ties broken by id', () => {
    const old = sup({ id: '00000000-0000-4000-8000-000000000009', fingerprint: FP, created_at: new Date('2025-01-01') });
    const newer = sup({ id: '00000000-0000-4000-8000-000000000001', fingerprint: FP, created_at: new Date('2026-01-01') });
    expect(pickSuppression(finding(), [newer, old])).toBe(old);
  });

  it('an invalid glob stored in the database never matches', () => {
    const bad = sup({ scope: 'rule_in_path', rule_id: 'rule-x', path_glob: '../**' });
    expect(pickSuppression(finding(), [bad])).toBeNull();
  });
});

describe('pickSuppression and expiry', () => {
  it('never returns an expired suppression, even if the caller forgot to filter it in SQL', () => {
    const expired = sup({ fingerprint: FP, expires_at: new Date('2020-01-01') });
    expect(pickSuppression(finding(), [expired])).toBeNull();
    expect(pickSuppression(finding(), [expired], Date.parse('2019-01-01'))).toBe(expired);
  });
});
