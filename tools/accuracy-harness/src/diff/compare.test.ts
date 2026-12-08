import { describe, expect, it } from 'vitest';
import { diffLocations, parseGitleaks, parseSemgrep, renderDiffReport } from './compare.js';

const L = (file: string, line: number, rule = 'r') => ({ file, line, rule });

describe('diffLocations', () => {
  it('pairs within tolerance, one to one, closest first, and lists the rest per side', () => {
    const d = diffLocations([L('a.js', 10), L('a.js', 12), L('b.js', 5)], [L('a.js', 11), L('c.js', 1)]);
    expect(d.both).toHaveLength(1);
    expect(d.both[0]!.a.line).toBe(10); // tie on distance 1: first A wins
    expect(d.onlyA.map((x) => `${x.file}:${x.line}`)).toEqual(['a.js:12', 'b.js:5']);
    expect(d.onlyB.map((x) => `${x.file}:${x.line}`)).toEqual(['c.js:1']);
  });
  it('does not pair across files or beyond the tolerance, and normalises /scan/ prefixes and backslashes', () => {
    expect(diffLocations([L('/scan/src/a.js', 10)], [L('src\\a.js', 13)]).both).toHaveLength(1);
    expect(diffLocations([L('a.js', 10)], [L('a.js', 14)]).both).toHaveLength(0);
    expect(diffLocations([L('a.js', 10)], [L('b.js', 10)]).both).toHaveLength(0);
  });
  it('counts add up: both + onlyA = |A| and both + onlyB = |B|', () => {
    const a = [L('x', 1), L('x', 2), L('x', 30)];
    const b = [L('x', 2), L('y', 2)];
    const d = diffLocations(a, b);
    expect(d.both.length + d.onlyA.length).toBe(a.length);
    expect(d.both.length + d.onlyB.length).toBe(b.length);
  });
});

describe('parsers', () => {
  it('parseSemgrep filters by CWE and keeps only location and rule', () => {
    const raw = { results: [
      { check_id: 'r.a', path: '/scan/a.js', start: { line: 3 }, extra: { metadata: { cwe: ['CWE-798: Use of Hard-coded Credentials'] }, lines: 'SECRET' } },
      { check_id: 'r.b', path: '/scan/a.js', start: { line: 9 }, extra: { metadata: { cwe: 'CWE-78: x' } } },
      { check_id: 'r.c', path: '/scan/b.js', start: { line: 1 }, extra: {} },
    ] };
    expect(parseSemgrep(raw, /\bCWE-798\b/)).toEqual([{ file: '/scan/a.js', line: 3, rule: 'r.a' }]);
    expect(parseSemgrep(raw)).toHaveLength(3);
  });
  it('parseGitleaks never copies Secret or Match', () => {
    const got = parseGitleaks([{ RuleID: 'g', File: '/scan/c.js', StartLine: 7, Secret: 'do-not-copy', Match: 'do-not-copy' }]);
    expect(got).toEqual([{ file: '/scan/c.js', line: 7, rule: 'g' }]);
    expect(JSON.stringify(got)).not.toContain('do-not-copy');
  });
});

describe('renderDiffReport', () => {
  it('states the worklist framing, counts and the no-second-code-engine finding', () => {
    const diff = diffLocations([L('a.js', 1, 'r.a')], [L('a.js', 40, 'g.b')]);
    const md = renderDiffReport({ generatedAt: 't', semgrepVersion: '1.0', engineA: 'A', engineB: 'B', failedTargets: ['vuln-x'], targets: [{ target: 'fx', semgrepCount: 1, gitleaksCount: 1, diff, label: () => 'VX-1 (module 06 hardcoded-secret)' }] });
    expect(md).toContain('| fx | 1 | 1 | 0 | 1 | 1 |');
    expect(md).toContain('not an accuracy claim');
    expect(md).toContain('No second engine for application code');
    expect(md).toContain('a.js:1 | r.a | VX-1');
    expect(md).toContain('vuln-x');
  });
});
