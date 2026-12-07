import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isSafeRelativePath, parseManifest } from './changed-files.js';
import { TargetListError, prepareTargets, renderTargetsFile, validateTargets } from './targeted-scan.js';

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'targets-test-'));
});
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

describe('isSafeRelativePath', () => {
  it.each(['a.ts', 'src/a/b.ts', 'a..b.ts', '.github/ci.yml'])('accepts %s', (p) => {
    expect(isSafeRelativePath(p)).toBe(true);
  });
  it.each(['', '/etc/passwd', '../x', 'a/../b', 'a//b', './a', 'a\\b', 'C:/x', 'a\nb', 'a\0b', 'x'.repeat(1025)])(
    'rejects %j',
    (p) => {
      expect(isSafeRelativePath(p)).toBe(false);
    },
  );
});

describe('validateTargets / prepareTargets', () => {
  it('sorts and de-duplicates', () => {
    expect(validateTargets(['b.ts', 'a.ts', 'b.ts'])).toEqual(['a.ts', 'b.ts']);
  });
  it('throws (without echoing the path) on an unsafe path', () => {
    try {
      validateTargets(['ok.ts', '../secret-name']);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(TargetListError);
      expect((e as Error).message).not.toContain('secret-name');
    }
  });
  it('throws above the cap', () => {
    expect(() => validateTargets(['a', 'b', 'c'], 2)).toThrow(TargetListError);
  });
  it('writes one path per line under <jobDir>/targets/files.txt', async () => {
    const p = await prepareTargets(tmp, ['src/b.ts', 'src/a.ts']);
    expect(p).toMatchObject({ containerDir: '/targets', count: 2 });
    expect(await readFile(join(p.hostDir, 'files.txt'), 'utf8')).toBe('src/a.ts\nsrc/b.ts\n');
  });
  it('renders an empty list as an empty file', () => {
    expect(renderTargetsFile([])).toBe('');
  });
});

describe('parseManifest', () => {
  const good = { path: 'a.ts', sha256: 'a'.repeat(64), size: 1 };
  it('parses a valid manifest', () => {
    expect(parseManifest(JSON.stringify([good]))).toEqual([good]);
  });
  it.each([
    ['not json', '{'],
    ['not an array', '{}'],
    ['bad hash', JSON.stringify([{ ...good, sha256: 'zz' }])],
    ['unsafe path', JSON.stringify([{ ...good, path: '../x' }])],
    ['extra field', JSON.stringify([{ ...good, extra: 1 }])],
  ])('returns null for %s (caller runs a full scan)', (_n, text) => {
    expect(parseManifest(text)).toBeNull();
  });
});
