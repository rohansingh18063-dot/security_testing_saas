import { describe, expect, it } from 'vitest';
import { checkFloors, parseFloors, type FloorsFile } from './floors.js';
import { buildRows, type RowCounts } from './rows.js';

const c = (p: Partial<RowCounts>): RowCounts => ({
  moduleId: '06', language: 'python', split: 'dev', splitDefaulted: false, tp: 0, fp: 0, fn: 0, lookAlikeHits: 0, unconfirmedMatched: 0, unconfirmedMissed: 0, ...p,
});
const file = (floors: FloorsFile['floors'], holdoutFloors?: FloorsFile['holdoutFloors']): FloorsFile => ({ schema: 1, floors, holdoutFloors });

describe('checkFloors', () => {
  it('passes when measured is at or above the floor, fails below', () => {
    const rows = buildRows([c({ tp: 9, fp: 1, fn: 0 })]); // precision 0.9, recall 1
    expect(checkFloors(rows, file({ '06': { precision: 0.9, recall: 1 } })).passed).toBe(true);
    const r = checkFloors(rows, file({ '06': { precision: 0.95, recall: 1 } }));
    expect(r.passed).toBe(false);
    expect(r.failures[0]).toContain('module 06 all precision 0.900 (N=10)');
  });
  it('null floors enforce nothing; unmeasured floored modules do not fail unless strict', () => {
    const rows = buildRows([c({ tp: 1 })]);
    const f = file({ '06': { precision: null, recall: null }, '05': { precision: 0.8, recall: null } });
    const r = checkFloors(rows, f);
    expect(r.passed).toBe(true);
    expect(r.checks.find((k) => k.moduleId === '05' && k.metric === 'precision')!.status).toBe('not-measured');
    expect(checkFloors(rows, f, { strictMissing: true }).passed).toBe(false);
  });
  it('a metric with N = 0 is not measured, not a pass', () => {
    const rows = buildRows([c({ tp: 0, fp: 2 })]); // recall denominator 0
    const r = checkFloors(rows, file({ '06': { precision: null, recall: 0.5 } }));
    expect(r.checks[1]!.status).toBe('not-measured');
  });
  it('holdout floors apply only to holdout rows', () => {
    const rows = buildRows([c({ tp: 5, fn: 5, split: 'holdout' }), c({ tp: 10, language: 'javascript' })]);
    const r = checkFloors(rows, file({ '06': { precision: null, recall: null } }, { '06': { precision: null, recall: 0.9 } }));
    expect(r.passed).toBe(false);
    expect(r.failures[0]).toContain('holdout recall 0.500');
  });
  it('parseFloors rejects bad shapes and out-of-range values', () => {
    expect(() => parseFloors({})).toThrow();
    expect(() => parseFloors({ schema: 1, floors: { '06': { precision: 1.5, recall: null } } })).toThrow();
    expect(parseFloors({ schema: 1, floors: { '06': { precision: 0.5, recall: null } } }).floors['06']!.precision).toBe(0.5);
  });
});
