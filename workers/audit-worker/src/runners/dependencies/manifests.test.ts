import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { classifyDependencyFile, findManifests } from './manifests.js';

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'manifests-test-'));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function touch(rel: string): Promise<void> {
  const p = join(root, rel);
  await mkdir(dirname(p), { recursive: true });
  await writeFile(p, '');
}

describe('classifyDependencyFile', () => {
  it.each([
    ['package.json', 'npm', 'manifest'],
    ['package-lock.json', 'npm', 'lockfile'],
    ['npm-shrinkwrap.json', 'npm', 'lockfile'],
    ['yarn.lock', 'npm', 'lockfile'],
    ['pnpm-lock.yaml', 'npm', 'lockfile'],
    ['requirements.txt', 'pypi', 'lockfile'],
    ['requirements-dev.txt', 'pypi', 'lockfile'],
    ['Pipfile', 'pypi', 'manifest'],
    ['Pipfile.lock', 'pypi', 'lockfile'],
    ['poetry.lock', 'pypi', 'lockfile'],
    ['pyproject.toml', 'pypi', 'manifest'],
    ['uv.lock', 'pypi', 'lockfile'],
  ])('%s -> %s %s', (name, ecosystem, role) => {
    expect(classifyDependencyFile(name)).toEqual({ ecosystem, role });
  });

  it.each(['README.md', 'package.json.bak', 'requirements.txt.orig', 'my-requirements.txt', 'Cargo.lock', 'Package.json'])(
    'ignores %s',
    (name) => {
      expect(classifyDependencyFile(name)).toBeNull();
    },
  );
});

describe('findManifests', () => {
  it('returns nothing for a tree without manifests', async () => {
    await touch('src/index.ts');
    expect(await findManifests(root)).toEqual({ ecosystems: [], truncated: false });
  });

  it('groups manifests and lockfiles per ecosystem with relative, sorted paths', async () => {
    await touch('package.json');
    await touch('package-lock.json');
    await touch('services/api/package.json');
    await touch('requirements.txt');
    await touch('pyproject.toml');
    const r = await findManifests(root);
    expect(r.ecosystems).toEqual([
      { name: 'npm', manifests: ['package.json', 'services/api/package.json'], lockfiles: ['package-lock.json'] },
      { name: 'pypi', manifests: ['pyproject.toml'], lockfiles: ['requirements.txt'] },
    ]);
  });

  it('reports a manifest without a lockfile as an ecosystem with no lockfiles', async () => {
    await touch('package.json');
    const r = await findManifests(root);
    expect(r.ecosystems).toEqual([{ name: 'npm', manifests: ['package.json'], lockfiles: [] }]);
  });

  it('skips node_modules and .git', async () => {
    await touch('node_modules/left-pad/package.json');
    await touch('.git/package.json');
    await touch('sub/node_modules/x/package-lock.json');
    expect((await findManifests(root)).ecosystems).toEqual([]);
  });

  it.skipIf(process.platform === 'win32')('does not follow or classify symlinks', async () => {
    await touch('real/package.json');
    await symlink(join(root, 'real'), join(root, 'linked-dir'));
    await symlink(join(root, 'real', 'package.json'), join(root, 'yarn.lock'));
    const r = await findManifests(root);
    expect(r.ecosystems).toEqual([{ name: 'npm', manifests: ['real/package.json'], lockfiles: [] }]);
  });

  it('respects the depth limit', async () => {
    await touch('a/b/c/package.json');
    expect((await findManifests(root, { maxEntries: 1000, maxDepth: 2 })).ecosystems).toEqual([]);
    expect((await findManifests(root, { maxEntries: 1000, maxDepth: 3 })).ecosystems).toHaveLength(1);
  });

  it('stops at the entry limit and says so', async () => {
    for (let i = 0; i < 10; i++) await touch(`f${String(i).padStart(2, '0')}.txt`);
    await touch('zz/package.json');
    const r = await findManifests(root, { maxEntries: 5, maxDepth: 12 });
    expect(r.truncated).toBe(true);
    expect(r.ecosystems).toEqual([]);
  });
});
