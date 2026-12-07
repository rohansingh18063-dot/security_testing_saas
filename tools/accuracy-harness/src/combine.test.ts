import { describe, expect, it } from 'vitest';
import { combine, renderCombinedMarkdown, type FixtureReportJson } from './combine.js';
import { checkFloors } from './floors.js';
import { renderRowsTable } from './report.js';
import { buildRows, type RowCounts } from './rows.js';

const cell = (p: Partial<RowCounts>): RowCounts => ({
  moduleId: '06', language: 'python', split: 'dev', splitDefaulted: true, tp: 0, fp: 0, fn: 0, lookAlikeHits: 0, unconfirmedMatched: 0, unconfirmedMissed: 0, ...p,
});
const rep = (name: string, counts: RowCounts[]): FixtureReportJson => ({ counts, scannerVersions: ['gitleaks 8.21.2'], fixture: { name, kind: 'vulnerable', language: 'python', split: null } });

describe('report rendering', () => {
  it('renders precision and recall with value, Wilson bounds and N, and no overall row', () => {
    const md = renderRowsTable(buildRows([cell({ tp: 9, fn: 0 })])).join('\n');
    expect(md).toContain('1.00 [0.70, 1.00] N=9');
    expect(md).not.toMatch(/overall/i);
    expect(md).toContain('dev (default)');
  });
  it('shows "not measured" where N is zero', () => {
    const md = renderRowsTable(buildRows([cell({ fp: 1 })])).join('\n');
    expect(md).toContain('not measured');
  });
  it('combines reports across fixtures per module and states failures plainly', () => {
    const c = combine(
      [
        { moduleId: '06', reports: [rep('a', [cell({ tp: 3 }), cell({ moduleId: '01', tp: 99 })]), rep('b', [cell({ tp: 3, fn: 3 })])] },
        { moduleId: '05', reports: [], failure: 'docker not available' },
      ],
      '2026-01-01T00:00:00Z',
      null,
    );
    const total = c.rows.find((r) => r.moduleId === '06' && r.language === 'all' && (r.split as string) === 'all')!;
    expect([total.tp, total.fn]).toEqual([6, 3]);
    expect(c.rows.some((r) => r.moduleId === '01')).toBe(false); // other modules' cells in a module run are dropped
    const md = renderCombinedMarkdown(c);
    expect(md).toContain('05: NOT MEASURED (docker not available)');
    expect(md).toContain('## Floors');
    expect(md).toContain('No floors file was applied.');
  });
  it('lists floor failures in the markdown', () => {
    const rows = buildRows([cell({ tp: 1, fn: 1 })]);
    const floors = checkFloors(rows, { schema: 1, floors: { '06': { precision: null, recall: 0.9 } } });
    const md = renderCombinedMarkdown({ generatedAt: 'x', modules: [], rows, floors });
    expect(md).toContain('FAIL:');
    expect(md).toContain('below floor 0.9');
  });
});
