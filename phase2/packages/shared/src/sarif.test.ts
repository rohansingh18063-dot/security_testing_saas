import { describe, expect, it } from 'vitest';
import { MASK_FIXED } from './mask.js';
import { sarifLevel, sarifRelativeUri, toSarif, type SarifInputFinding } from './sarif.js';

const f = (over: Partial<SarifInputFinding> = {}): SarifInputFinding => ({
  ruleId: 'r1',
  title: 'Title',
  description: null,
  severity: 'high',
  filePath: 'src/a.ts',
  line: 3,
  moduleId: '01',
  ...over,
});
const audit = { id: 'aud-1', projectName: 'Demo' };

describe('sarifLevel', () => {
  it.each([
    ['critical', 'error'],
    ['high', 'error'],
    ['medium', 'warning'],
    ['low', 'note'],
    ['info', 'note'],
    ['weird', 'note'],
  ])('%s -> %s', (s, l) => expect(sarifLevel(s)).toBe(l));
});

describe('sarifRelativeUri', () => {
  it('normalises and encodes', () => {
    expect(sarifRelativeUri('./src\\my file.ts')).toBe('src/my%20file.ts');
    expect(sarifRelativeUri('/etc/x')).toBe('etc/x');
  });
  it.each(['../x', 'a/../b', 'C:\\x\\y', '//host/share', '', '.', null])('rejects %s', (p) =>
    expect(sarifRelativeUri(p as string | null)).toBeNull(),
  );
});

describe('toSarif', () => {
  it('produces a 2.1.0 log with deduplicated rules and rule indexes', () => {
    const log = toSarif({ audit, findings: [f(), f({ line: 9 }), f({ ruleId: 'r0', title: 'Other' })] });
    expect(log.version).toBe('2.1.0');
    expect(log.runs).toHaveLength(1);
    const run = log.runs[0]!;
    expect(run.tool.driver.rules.map((r) => r.id)).toEqual(['r0', 'r1']);
    expect(run.results.map((r) => [r.ruleId, r.ruleIndex])).toEqual([
      ['r0', 0],
      ['r1', 1],
      ['r1', 1],
    ]);
    expect(run.properties.findingCount).toBe(3);
  });

  it('adds a region only for valid lines and omits the location for unsafe paths', () => {
    const run = toSarif({
      audit,
      findings: [f({ line: 0, ruleId: 'a' }), f({ filePath: '../x', ruleId: 'b' }), f({ filePath: null, ruleId: 'c' })],
    }).runs[0]!;
    expect(run.results[0]!.locations![0]!.physicalLocation.region).toBeUndefined();
    expect(run.results[1]!.locations).toBeUndefined();
    expect(run.results[2]!.locations).toBeUndefined();
  });

  it('is deterministic regardless of input order', () => {
    const a = [f({ ruleId: 'x', line: 2 }), f({ ruleId: 'y' }), f({ ruleId: 'x', line: 1 })];
    expect(JSON.stringify(toSarif({ audit, findings: a }))).toBe(
      JSON.stringify(toSarif({ audit, findings: [...a].reverse() })),
    );
  });

  it('never emits snippet/evidence fields and scrubs credential-looking text', () => {
    const fake = 'AKIAIOSFODNN7EXAMPLE'; // AWS documentation example key, not real
    const text = JSON.stringify(toSarif({ audit, findings: [f({ title: `Key ${fake}`, description: `found ${fake}` })] }));
    expect(text).not.toContain(fake);
    expect(text).toContain(MASK_FIXED);
    expect(text).not.toMatch(/snippet|evidence|"raw"/i);
  });

  it('records truncation and handles an empty list', () => {
    const run = toSarif({ audit, findings: [], truncated: true }).runs[0]!;
    expect(run.results).toEqual([]);
    expect(run.properties.truncated).toBe(true);
  });
});
