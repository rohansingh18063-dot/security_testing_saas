import { describe, expect, it } from 'vitest';
import {
  DB_FRESH_DAYS,
  DB_STALE_DAYS,
  bumpKind,
  buildUpgradePlan,
  classifyLicense,
  compareVersions,
  dbFreshness,
  summarizeLicenses,
} from './deps.js';

const NOW = '2026-06-10T12:00:00.000Z';
const daysAgo = (d: number): string => new Date(Date.parse(NOW) - d * 86_400_000).toISOString();

describe('constants', () => {
  it('match the contract', () => {
    expect(DB_FRESH_DAYS).toBe(3);
    expect(DB_STALE_DAYS).toBe(7);
  });
});

describe('dbFreshness', () => {
  const table: [string, string | null, string, number | null, string][] = [
    ['just updated', daysAgo(0), NOW, 0, 'fresh'],
    ['exactly 3 days is fresh', daysAgo(3), NOW, 3, 'fresh'],
    ['just over 3 days is aging', daysAgo(3.5), NOW, 3.5, 'aging'],
    ['exactly 7 days is aging', daysAgo(7), NOW, 7, 'aging'],
    ['over 7 days is stale', daysAgo(8), NOW, 8, 'stale'],
    ['null is unknown', null, NOW, null, 'unknown'],
    ['garbage is unknown', 'not-a-date', NOW, null, 'unknown'],
    ['bad now is unknown', daysAgo(1), 'nope', null, 'unknown'],
    ['future timestamp counts as age 0', daysAgo(-2), NOW, 0, 'fresh'],
  ];
  it.each(table)('%s', (_n, updated, now, age, level) => {
    expect(dbFreshness(updated, now)).toEqual({ ageDays: age, level });
  });
});

describe('compareVersions: npm (semver 2.0)', () => {
  const table: [string, string, number][] = [
    ['1.0.0', '1.0.0', 0],
    ['1.0', '1.0.0', 0],
    ['v1.2.3', '1.2.3', 0],
    ['1.0.0+build.1', '1.0.0+build.2', 0],
    ['1.0.0-rc.1', '1.0.0', -1],
    ['1.0.0', '1.0.0-rc.1', 1],
    ['10.0.0', '9.0.0', 1],
    ['1.10.0', '1.9.0', 1],
    ['1.0.0-alpha', '1.0.0-alpha.1', -1],
    ['1.0.0-alpha.1', '1.0.0-alpha.beta', -1],
    ['1.0.0-alpha.beta', '1.0.0-beta', -1],
    ['1.0.0-beta.2', '1.0.0-beta.11', -1],
    ['1.0.0-beta.11', '1.0.0-rc.1', -1],
    ['1.0.0-1', '1.0.0-alpha', -1],
    ['99999999999999999999.0.0', '99999999999999999998.0.0', 1],
  ];
  it.each(table)('%s vs %s', (a, b, want) => {
    expect(compareVersions('npm', a, b)).toBe(want);
    expect(compareVersions('npm', b, a)).toBe(-want || 0);
  });
});

describe('compareVersions: pypi (PEP 440)', () => {
  const table: [string, string, number][] = [
    ['1.0', '1.0.0', 0],
    ['2.0.0b1', '2.0.0', -1],
    ['2.0.0rc1', '2.0.0c1', 0],
    ['2.0.0a1', '2.0.0b1', -1],
    ['2.0.0b1', '2.0.0rc1', -1],
    ['1.0.dev1', '1.0a1', -1],
    ['1.0a1.dev1', '1.0a1', -1],
    ['1.0', '1.0.post1', -1],
    ['1.0.post1', '1.0.post2', -1],
    ['1.0-1', '1.0.post1', 0],
    ['1.0.post1.dev1', '1.0.post1', -1],
    ['1!1.0', '2.0', 1],
    ['10.0', '9.0', 1],
    ['1.0+local.1', '1.0', 1],
    ['1.0+abc', '1.0+1', -1],
    ['V1.0', '1.0', 0],
    ['1.0.0.0', '1', 0],
    ['1.0RC1', '1.0rc1', 0],
  ];
  it.each(table)('%s vs %s', (a, b, want) => {
    expect(compareVersions('pypi', a, b)).toBe(want);
    expect(compareVersions('pypi', b, a)).toBe(-want || 0);
  });
});

describe('compareVersions: fallback and robustness', () => {
  it('unknown ecosystem uses natural compare', () => {
    expect(compareVersions('gem', '1.10', '1.9')).toBe(1);
    expect(compareVersions('gem', 'abc', 'abd')).toBe(-1);
    expect(compareVersions('gem', 'x', 'x')).toBe(0);
  });
  it('unparseable versions fall back instead of throwing', () => {
    expect(() => compareVersions('npm', 'latest', '1.0.0')).not.toThrow();
    expect(() => compareVersions('pypi', '???', '')).not.toThrow();
    expect(compareVersions('npm', 'next', 'next')).toBe(0);
  });
  it('non-string input never throws', () => {
    expect(() => compareVersions('npm', undefined as unknown as string, null as unknown as string)).not.toThrow();
    expect(() => compareVersions(undefined as unknown as string, '1', '2')).not.toThrow();
  });
});

describe('bumpKind', () => {
  const table: [string, string, string, string][] = [
    ['npm', '1.2.3', '2.0.0', 'major'],
    ['npm', '1.2.3', '1.3.0', 'minor'],
    ['npm', '1.2.3', '1.2.4', 'patch'],
    ['npm', '1.0.0-rc.1', '1.0.0', 'patch'],
    ['npm', '2.0.0', '1.0.0', 'unknown'],
    ['npm', '1.0.0', '1.0.0', 'unknown'],
    ['npm', 'latest', '1.0.0', 'unknown'],
    ['pypi', '1.4.2', '2.0', 'major'],
    ['pypi', '1.4.2', '1.5', 'minor'],
    ['pypi', '1.4.2', '1.4.3', 'patch'],
    ['pypi', '2.0', '1!1.0', 'major'],
    ['pypi', '1.0', 'garbage', 'unknown'],
  ];
  it.each(table)('%s %s -> %s = %s', (eco, from, to, want) => {
    expect(bumpKind(eco, from, to)).toBe(want);
  });
});

describe('buildUpgradePlan', () => {
  const f = (
    ruleId: string,
    severity: 'critical' | 'high' | 'medium' | 'low' | 'info',
    name: string,
    installedVersion: string,
    fixedVersion?: string | null,
    ecosystem = 'npm',
  ) => ({ ruleId, severity, package: { ecosystem, name, installedVersion, fixedVersion } });

  it('picks the highest fixed version so one upgrade fixes everything', () => {
    const plan = buildUpgradePlan([
      f('CVE-1', 'high', 'lib', '1.0.0', '1.0.5'),
      f('CVE-2', 'critical', 'lib', '1.0.0', '1.2.0'),
      f('CVE-3', 'low', 'lib', '1.0.0', '1.1.0'),
    ]);
    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({
      name: 'lib',
      recommendedVersion: '1.2.0',
      fixesCount: 3,
      maxSeverity: 'critical',
      bump: 'minor',
      advisoryIds: ['CVE-1', 'CVE-2', 'CVE-3'],
    });
  });

  it('compares versions numerically, not as strings', () => {
    const plan = buildUpgradePlan([f('A', 'low', 'x', '1.0.0', '1.9.0'), f('B', 'low', 'x', '1.0.0', '1.10.0')]);
    expect(plan[0]!.recommendedVersion).toBe('1.10.0');
  });

  it('handles an advisory with no fix', () => {
    const plan = buildUpgradePlan([f('CVE-9', 'high', 'old', '0.1.0', null), f('CVE-10', 'low', 'old', '0.1.0')]);
    expect(plan[0]).toMatchObject({ recommendedVersion: null, fixesCount: 0, bump: 'unknown', note: 'No fixed version published yet' });
  });

  it('notes advisories that still have no fix when others do', () => {
    const plan = buildUpgradePlan([f('A', 'high', 'p', '1.0.0', '1.0.1'), f('B', 'high', 'p', '1.0.0', null)]);
    expect(plan[0]!.recommendedVersion).toBe('1.0.1');
    expect(plan[0]!.fixesCount).toBe(1);
    expect(plan[0]!.note).toContain('1 more has no published fix');
  });

  it('prefers the same major line when several fixed versions are listed', () => {
    const plan = buildUpgradePlan([f('A', 'high', 'p', '1.2.0', '2.0.1, 1.2.9')]);
    expect(plan[0]!.recommendedVersion).toBe('1.2.9');
    expect(plan[0]!.bump).toBe('patch');
  });

  it('flags major bumps', () => {
    const plan = buildUpgradePlan([f('A', 'high', 'p', '1.2.0', '2.0.0')]);
    expect(plan[0]!.bump).toBe('major');
    expect(plan[0]!.note).toContain('breaking');
  });

  it('keeps different installed versions and ecosystems apart', () => {
    const plan = buildUpgradePlan([
      f('A', 'low', 'p', '1.0.0', '1.0.1'),
      f('B', 'low', 'p', '2.0.0', '2.0.1'),
      f('C', 'low', 'p', '1.0.0', '1.0.1', 'pypi'),
    ]);
    expect(plan).toHaveLength(3);
  });

  it('sorts by severity, then fixes desc, then name', () => {
    const plan = buildUpgradePlan([
      f('1', 'low', 'zeta', '1.0.0', '1.0.1'),
      f('2', 'critical', 'beta', '1.0.0', '1.0.1'),
      f('3', 'critical', 'alpha', '1.0.0', '1.0.1'),
      f('4', 'critical', 'gamma', '1.0.0', '1.0.1'),
      f('5', 'critical', 'gamma', '1.0.0', '1.0.1'),
      f('6', 'high', 'omega', '1.0.0', '1.0.1'),
    ]);
    expect(plan.map((p) => p.name)).toEqual(['gamma', 'alpha', 'beta', 'omega', 'zeta']);
  });

  it('ignores a fixed version that is not newer than the installed one', () => {
    const plan = buildUpgradePlan([f('A', 'high', 'p', '2.0.0', '1.0.0')]);
    expect(plan[0]!.recommendedVersion).toBeNull();
  });

  it('returns an empty plan for empty or malformed input', () => {
    expect(buildUpgradePlan([])).toEqual([]);
    expect(() => buildUpgradePlan([{} as never, null as never])).not.toThrow();
  });
});

describe('classifyLicense', () => {
  const table: [string, string][] = [
    ['MIT', 'permissive'],
    ['mit', 'permissive'],
    ['Apache-2.0', 'permissive'],
    ['BSD-2-Clause', 'permissive'],
    ['BSD-3-Clause', 'permissive'],
    ['ISC', 'permissive'],
    ['MPL-2.0', 'weak_copyleft'],
    ['LGPL-3.0-or-later', 'weak_copyleft'],
    ['LGPL-2.1-only', 'weak_copyleft'],
    ['GPL-3.0-only', 'strong_copyleft'],
    ['GPL-2.0+', 'strong_copyleft'],
    ['GPL-2.0-or-later', 'strong_copyleft'],
    ['AGPL-3.0-only', 'network_copyleft'],
    ['CC0-1.0', 'public_domain'],
    ['Unlicense', 'public_domain'],
    ['', 'proprietary_or_unknown'],
    ['   ', 'proprietary_or_unknown'],
    ['NOASSERTION', 'proprietary_or_unknown'],
    ['Some Custom Thing', 'proprietary_or_unknown'],
    ['LicenseRef-Proprietary', 'proprietary_or_unknown'],
    ['MIT OR GPL-3.0-only', 'permissive'],
    ['MIT AND GPL-3.0-only', 'strong_copyleft'],
    ['mit or gpl-3.0-only', 'permissive'],
    ['GPL-3.0-only OR AGPL-3.0-only', 'strong_copyleft'],
    ['(MIT OR Apache-2.0) AND GPL-2.0-only', 'strong_copyleft'],
    ['MIT OR (GPL-2.0-only AND AGPL-3.0-only)', 'permissive'],
    ['(GPL-2.0-only OR MPL-2.0) AND MIT', 'weak_copyleft'],
    ['GPL-2.0-only WITH Classpath-exception-2.0', 'strong_copyleft'],
    ['MIT OR Foo-Unknown', 'permissive'],
    ['MIT AND Foo-Unknown', 'proprietary_or_unknown'],
    ['Apache 2.0', 'permissive'],
    ['(MIT', 'proprietary_or_unknown'],
    ['MIT OR', 'proprietary_or_unknown'],
    [')(', 'proprietary_or_unknown'],
  ];
  it.each(table)('%j -> %s', (spdx, want) => {
    expect(classifyLicense(spdx).category).toBe(want);
  });

  it('returns a human label', () => {
    expect(classifyLicense('MIT').label).toBe('Permissive');
    expect(classifyLicense('').label).toBe('Unknown or proprietary');
  });
  it('never throws on non-strings', () => {
    expect(() => classifyLicense(undefined as unknown as string)).not.toThrow();
    expect(() => classifyLicense(42 as unknown as string)).not.toThrow();
  });
});

describe('summarizeLicenses', () => {
  it('counts items, categories, unknown and copyleft packages', () => {
    const s = summarizeLicenses([
      { licenses: ['MIT'] },
      { licenses: ['MIT'] },
      { licenses: ['Apache-2.0'] },
      { licenses: ['GPL-3.0-only'] },
      { licenses: ['MPL-2.0'] },
      { licenses: [] },
      { licenses: ['NOASSERTION'] },
    ]);
    expect(s.items[0]).toEqual({ license: 'MIT', category: 'permissive', count: 2 });
    expect(s.byCategory).toMatchObject({
      permissive: 3,
      strong_copyleft: 1,
      weak_copyleft: 1,
      proprietary_or_unknown: 2,
      network_copyleft: 0,
      public_domain: 0,
    });
    expect(s.unknownCount).toBe(2);
    expect(s.copyleftCount).toBe(2);
  });

  it('counts a multi-licence package once, under its most restrictive licence', () => {
    const s = summarizeLicenses([{ licenses: ['MIT', 'GPL-3.0-only', 'MIT'] }]);
    expect(s.byCategory.strong_copyleft).toBe(1);
    expect(s.byCategory.permissive).toBe(0);
    expect(s.copyleftCount).toBe(1);
  });

  it('handles empty and malformed input', () => {
    const empty = summarizeLicenses([]);
    expect(empty).toMatchObject({ items: [], unknownCount: 0, copyleftCount: 0 });
    expect(() => summarizeLicenses([{} as never, null as never])).not.toThrow();
  });
});
