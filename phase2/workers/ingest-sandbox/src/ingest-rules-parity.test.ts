// Guards against drift between the ZIP validator's rules (./checks.ts) and the copies in
// packages/shared/src/ingest-rules.ts that the GitHub tree check uses. Needs the shared barrel to export
// './ingest-rules.js' (see phase2/integration/a4-worker-github-ingest.md).
import { describe, expect, it } from 'vitest';
import { INGEST_LIMITS } from '@audit/shared';
import * as shared from '@audit/shared';
import * as zip from './checks.js';

const NAMES = [
  'a.txt',
  './a//b.txt',
  'src/app/main.ts',
  '/etc/passwd',
  'C:\\x',
  'a/../b',
  'a\\..\\b',
  'a\\b',
  'bad\u0000name',
  'spoof\u202Eexe.txt',
  'e\u0301.txt',
  'node_modules/x/y.js',
  'pkg/.git/config',
  '__MACOSX/._a',
  'docs/.DS_Store',
  'CON',
  'aux.txt',
  'dir/name.',
  'a:b',
  'x'.repeat(300),
  Array.from({ length: 45 }, () => 'd').join('/') + '/f',
  '',
  '日本語/ファイル.txt',
];

describe('shared ingest-rules match the ZIP validator rules', () => {
  it.each(NAMES)('normalizeEntryName/limits/windows/exclude agree for %j', (n) => {
    expect(shared.normalizeEntryName(n)).toEqual(zip.normalizeEntryName(n));
    expect(shared.safeLabel(n)).toBe(zip.safeLabel(n));
    expect(shared.checkPathLimits(n, INGEST_LIMITS)).toEqual(zip.checkPathLimits(n, INGEST_LIMITS));
    expect(shared.checkWindowsNames(n)).toEqual(zip.checkWindowsNames(n));
    expect(shared.excludeReason(n)).toBe(zip.excludeReason(n));
    expect(shared.collisionKey(n)).toBe(zip.collisionKey(n));
    expect(shared.pathDepth(n)).toBe(zip.pathDepth(n));
  });

  it('CollisionTracker reaches the same verdicts', () => {
    const seq: [string, boolean][] = [['a', true], ['a/b', false], ['A/c', false], ['a/b', false], ['x', false], ['x/y', false], ['\u00e9', false], ['e\u0301', false]];
    const s = new shared.CollisionTracker();
    const z = new zip.CollisionTracker();
    for (const [name, dir] of seq) expect(s.add(name, dir)).toEqual(z.add(name, dir));
  });

  it('contentHashInput and comparePaths are identical', () => {
    const files = [
      { path: 'b/z.txt', sha256: 'b'.repeat(64) },
      { path: 'a.txt', sha256: 'a'.repeat(64) },
      { path: 'B', sha256: 'c'.repeat(64) },
      { path: '\u00e9', sha256: 'd'.repeat(64) },
    ];
    expect(shared.contentHashInput(files)).toBe(zip.contentHashInput(files));
    expect(shared.comparePaths('a', 'b')).toBe(zip.comparePaths('a', 'b'));
    expect(shared.comparePaths('b', 'a')).toBe(zip.comparePaths('b', 'a'));
  });

  it('excluded name lists are the same', () => {
    expect([...shared.EXCLUDED_SEGMENTS]).toEqual([...zip.EXCLUDED_SEGMENTS]);
    expect([...shared.EXCLUDED_BASENAMES]).toEqual([...zip.EXCLUDED_BASENAMES]);
  });
});
