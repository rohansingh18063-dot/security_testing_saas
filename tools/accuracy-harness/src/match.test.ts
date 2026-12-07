import { describe, expect, it } from 'vitest';
import type { NormalizedFinding } from '@audit/shared';
import { matchFixture, type GroundTruth, type GroundTruthIssue } from './match.js';

export const finding = (p: Partial<NormalizedFinding>): NormalizedFinding => ({
  scanner: 'test',
  scannerVersion: '0',
  ruleId: 'r',
  moduleId: '06',
  title: 'finding',
  severity: 'high',
  confidence: 'likely',
  ...p,
});

export const issue = (p: Partial<GroundTruthIssue>): GroundTruthIssue => ({
  id: 'X-1',
  moduleId: '06',
  category: 'hardcoded-secret',
  file: 'src/a.js',
  line: 10,
  severity: 'high',
  confirmed: true,
  ...p,
});

export const gt = (p: Partial<GroundTruth>): GroundTruth => ({
  fixture: 'fx',
  kind: 'vulnerable',
  language: 'javascript',
  issues: [],
  lookAlikes: [],
  ...p,
});

describe('matchFixture', () => {
  it('matches on module, file and line within 3', () => {
    const r = matchFixture(gt({ issues: [issue({})] }), [finding({ file: 'src/a.js', line: 13 })]);
    expect(r.matched).toHaveLength(1);
    expect(r.missedConfirmed).toHaveLength(0);
  });

  it('does not match when line differs by 4', () => {
    const r = matchFixture(gt({ issues: [issue({})] }), [finding({ file: 'src/a.js', line: 14 })]);
    expect(r.matched).toHaveLength(0);
    expect(r.missedConfirmed).toHaveLength(1);
    expect(r.unmatchedFindings).toHaveLength(1);
  });

  it('does not match a different module or file', () => {
    const r = matchFixture(gt({ issues: [issue({})] }), [
      finding({ moduleId: '01', file: 'src/a.js', line: 10 }),
      finding({ file: 'src/b.js', line: 10 }),
    ]);
    expect(r.matched).toHaveLength(0);
  });

  it('matches each issue at most once; the duplicate becomes a false positive', () => {
    const r = matchFixture(gt({ issues: [issue({})] }), [
      finding({ file: 'src/a.js', line: 12 }),
      finding({ file: 'src/a.js', line: 10 }),
    ]);
    expect(r.matched).toHaveLength(1);
    expect(r.matched[0]!.finding.line).toBe(10); // closest wins
    expect(r.unmatchedFindings).toHaveLength(1);
  });

  it('module 05: more advisories for an already matched package are extras, not false positives', () => {
    const dep = issue({ moduleId: '05', file: 'package.json', line: undefined, package: 'lodash' });
    const a = finding({ moduleId: '05', file: 'package.json', title: 'lodash: prototype pollution' });
    const b = finding({ moduleId: '05', file: 'package.json', title: 'lodash: command injection' });
    const other = finding({ moduleId: '05', file: 'package.json', title: 'minimist: prototype pollution' });
    const r = matchFixture(gt({ issues: [dep] }), [a, b, other]);
    expect(r.matched).toHaveLength(1);
    expect(r.extraAdvisories).toHaveLength(1);
    expect(r.unmatchedFindings).toHaveLength(1);
  });

  it('matches module 05 on file and package name, ignoring line', () => {
    const dep = issue({ moduleId: '05', file: 'package.json', line: undefined, package: 'lodash' });
    const hit = finding({ moduleId: '05', file: 'package.json', title: 'lodash: prototype pollution' });
    const wrongPkg = finding({ moduleId: '05', file: 'package.json', title: 'lodash-es: something' });
    expect(matchFixture(gt({ issues: [dep] }), [hit]).matched).toHaveLength(1);
    expect(matchFixture(gt({ issues: [dep] }), [wrongPkg]).matched).toHaveLength(0);
  });

  it('matches the package name from the description too', () => {
    const dep = issue({ moduleId: '05', file: 'package.json', line: undefined, package: 'express' });
    const f = finding({ moduleId: '05', file: 'package.json', title: 'CVE-1', description: 'Package express 4.0.0 is affected' });
    expect(matchFixture(gt({ issues: [dep] }), [f]).matched).toHaveLength(1);
  });

  it('matches module 05 by finding.package.name, case-insensitively, across lockfile and manifest', () => {
    const dep = issue({ moduleId: '05', file: 'requirements.txt', line: undefined, package: 'PyYAML' });
    const f = {
      ...finding({ moduleId: '05', file: 'requirements.txt', title: 'unrelated title' }),
      package: { ecosystem: 'pypi', name: 'pyyaml', installedVersion: '5.3' },
    } as NormalizedFinding;
    expect(matchFixture(gt({ issues: [dep] }), [f]).matched).toHaveLength(1);

    const npmDep = issue({ moduleId: '05', file: 'package.json', line: 12, package: 'lodash' });
    const lockFinding = {
      ...finding({ moduleId: '05', file: 'package-lock.json', title: 'x' }),
      package: { ecosystem: 'npm', name: 'lodash', installedVersion: '4.17.15' },
    } as NormalizedFinding;
    expect(matchFixture(gt({ issues: [npmDep] }), [lockFinding]).matched).toHaveLength(1);
  });

  it('does not match module 05 when the package name or directory differs', () => {
    const dep = issue({ moduleId: '05', file: 'package-lock.json', line: undefined, package: 'lodash' });
    const mk = (file: string, name: string): NormalizedFinding =>
      ({
        ...finding({ moduleId: '05', file, title: 'lodash 4.17.15: x' }),
        package: { ecosystem: 'npm', name, installedVersion: '1.0.0' },
      }) as NormalizedFinding;
    // structured name wins over a title that mentions lodash
    expect(matchFixture(gt({ issues: [dep] }), [mk('package-lock.json', 'lodash-es')]).matched).toHaveLength(0);
    expect(matchFixture(gt({ issues: [dep] }), [mk('sub/package-lock.json', 'lodash')]).matched).toHaveLength(0);
  });

  it('reports unconfirmed issues separately', () => {
    const r = matchFixture(gt({ issues: [issue({ confirmed: false })] }), []);
    expect(r.missedConfirmed).toHaveLength(0);
    expect(r.missedUnconfirmed).toHaveLength(1);
  });

  it('lets confirmed issues claim findings before unconfirmed ones', () => {
    const r = matchFixture(
      gt({ issues: [issue({ id: 'U', confirmed: false, line: 10 }), issue({ id: 'C', confirmed: true, line: 12 })] }),
      [finding({ file: 'src/a.js', line: 11 })],
    );
    expect(r.matched).toHaveLength(1);
    expect(r.matched[0]!.issue.id).toBe('C');
    expect(r.missedUnconfirmed.map((i) => i.id)).toEqual(['U']);
  });

  it('flags look-alike hits as false positives', () => {
    const r = matchFixture(
      gt({
        kind: 'safe',
        lookAlikes: [{ id: 'L-1', moduleId: '06', file: 'src/a.js', line: 5, why: 'env var read' }],
      }),
      [finding({ file: 'src/a.js', line: 6 }), finding({ file: 'src/z.js', line: 1 })],
    );
    expect(r.unmatchedFindings).toHaveLength(2);
    expect(r.lookAlikeHits).toHaveLength(1);
    expect(r.lookAlikeHits[0]!.lookAlike.id).toBe('L-1');
  });
});
