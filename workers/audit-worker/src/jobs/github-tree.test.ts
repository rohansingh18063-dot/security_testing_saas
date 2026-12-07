import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import * as tar from 'tar';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { INGEST_LIMITS, IngestManifestSchema } from '@audit/shared';
import { TreeLimitError, packAcceptedFiles, scanTree, type TreeEntryKind, type TreeFs } from './github-tree.js';

const sha = (s: string | Buffer): string => createHash('sha256').update(s).digest('hex');

/**
 * Independent re-statement of the ZIP validator's content hash (workers/ingest-sandbox/src/validate.ts +
 * checks.ts contentHashInput): sha256 over lines 'path\0sha256hex\n' sorted by plain code-point order.
 * Written out here on purpose so this test does not share code with the implementation under test.
 */
function zipAlgorithmHash(files: { path: string; sha256: string }[]): string {
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return sha(sorted.map((f) => `${f.path}\0${f.sha256}\n`).join(''));
}

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'gh-tree-test-'));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function put(rel: string, content: string): Promise<void> {
  const full = join(root, ...rel.split('/'));
  await mkdir(join(full, '..'), { recursive: true });
  await writeFile(full, content);
}

// ---- a fake filesystem so symlinks and special files can be modelled on any OS ---------------------------
type Node = TreeEntryKind | { file: number };
function fakeFs(tree: Record<string, Node>, hashOverride?: (p: string, max: number) => { sha256: string; size: number }) {
  const norm = (p: string) => p.replace(/\\/g, '/');
  const calls = { readdir: [] as string[], hashed: [] as string[] };
  const children = (dir: string): string[] => {
    const prefix = dir === '/t' ? '/t/' : `${dir}/`;
    const names = new Set<string>();
    for (const k of Object.keys(tree)) if (k.startsWith(prefix)) names.add(k.slice(prefix.length).split('/')[0]!);
    return [...names];
  };
  const fs: TreeFs = {
    async readdir(dir) {
      calls.readdir.push(norm(dir));
      return children(norm(dir));
    },
    async lstat(p) {
      const n = tree[norm(p)];
      if (n === undefined) throw new Error('ENOENT');
      if (typeof n === 'object') return { kind: 'file', size: n.file };
      return { kind: n, size: 0 };
    },
    async hashFile(p, max) {
      calls.hashed.push(norm(p));
      if (hashOverride) return hashOverride(norm(p), max);
      const n = tree[norm(p)] as { file: number };
      return { sha256: sha(norm(p)), size: n.file };
    },
  };
  return { fs, calls };
}

describe('scanTree on a real directory', () => {
  it('hashes files and produces the same contentHash as the ZIP validator algorithm', async () => {
    await put('src/index.ts', 'export const a = 1;\n');
    await put('README.md', '# hi\n');
    await put('a/b/c/deep.txt', 'deep');
    await put('Zed.txt', 'upper-case name sorts before lower-case');
    await put('b.txt', 'b');

    const r = await scanTree(root);
    expect(r.manifest.status).toBe('accepted');
    expect(IngestManifestSchema.safeParse(r.manifest).success).toBe(true);

    const expectedFiles = [
      { path: 'README.md', sha256: sha('# hi\n') },
      { path: 'Zed.txt', sha256: sha('upper-case name sorts before lower-case') },
      { path: 'a/b/c/deep.txt', sha256: sha('deep') },
      { path: 'b.txt', sha256: sha('b') },
      { path: 'src/index.ts', sha256: sha('export const a = 1;\n') },
    ];
    expect(r.manifest.files.map((f) => ({ path: f.path, sha256: f.sha256 }))).toEqual(expectedFiles);
    expect(r.manifest.contentHash).toBe(zipAlgorithmHash(expectedFiles));
    expect(r.files).toEqual(expectedFiles.map((f) => f.path));
    expect(r.manifest.stats.fileCount).toBe(5);
    expect(r.manifest.stats.totalBytes).toBe(r.manifest.files.reduce((n, f) => n + f.size, 0));
  });

  it('the hash text uses NUL between path and digest and a newline after each line', async () => {
    await put('x.txt', 'x');
    const r = await scanTree(root);
    expect(r.manifest.contentHash).toBe(sha(`x.txt\0${sha('x')}\n`));
  });

  it('is independent of creation order and changes when content changes', async () => {
    await put('b.txt', '2');
    await put('a.txt', '1');
    const h1 = (await scanTree(root)).manifest.contentHash;

    const other = await mkdtemp(join(tmpdir(), 'gh-tree-test2-'));
    try {
      await writeFile(join(other, 'a.txt'), '1');
      await writeFile(join(other, 'b.txt'), '2');
      expect((await scanTree(other)).manifest.contentHash).toBe(h1);
      await writeFile(join(other, 'b.txt'), '3');
      expect((await scanTree(other)).manifest.contentHash).not.toBe(h1);
    } finally {
      await rm(other, { recursive: true, force: true });
    }
  });

  it('excludes .git and node_modules (counted once each, never listed or hashed)', async () => {
    await put('app.js', 'ok');
    await put('.git/config', '[core]');
    await put('.git/objects/aa/bb', 'obj');
    await put('node_modules/pkg/index.js', 'x');
    await put('sub/node_modules/y.js', 'y');
    await put('.DS_Store', 'junk');

    const r = await scanTree(root);
    expect(r.manifest.status).toBe('accepted');
    expect(r.files).toEqual(['app.js']);
    expect(r.manifest.stats.excludedReasons).toEqual({ '.git': 1, node_modules: 2, '.DS_Store': 1 });
    expect(r.manifest.stats.excludedCount).toBe(4);
    expect(r.manifest.files.some((f) => f.path.startsWith('.git') || f.path.includes('node_modules'))).toBe(false);
  });

  it('skips and counts a real symlink without following it (skipped when the OS forbids symlinks)', async (ctx) => {
    await put('real.txt', 'data');
    try {
      await symlink(join(root, 'real.txt'), join(root, 'link.txt'));
    } catch {
      ctx.skip(); // for example Windows without the symlink privilege
      return;
    }
    const r = await scanTree(root);
    expect(r.files).toEqual(['real.txt']);
    expect(r.manifest.stats.excludedReasons).toEqual({ symlink: 1 });
  });

  it('rejects an empty tree and a tree that only holds skipped content', async () => {
    const empty = await scanTree(root);
    expect(empty.manifest.rejection?.code).toBe('empty_archive');
    expect(empty.files).toEqual([]);

    await put('node_modules/a.js', 'x');
    const onlyExcluded = await scanTree(root);
    expect(onlyExcluded.manifest.rejection?.code).toBe('empty_archive');
    expect(onlyExcluded.manifest.rejection?.detail).toMatch(/only contains files we skip/);
  });
});

describe('scanTree with a modelled filesystem', () => {
  it('skips and counts symlinks and special files, and never hashes or lists them', async () => {
    const { fs, calls } = fakeFs({
      '/t/a.txt': { file: 3 },
      '/t/link': 'symlink',
      '/t/dirlink': 'symlink',
      '/t/pipe': 'other',
      '/t/dev': 'other',
      '/t/src': 'dir',
      '/t/src/b.txt': { file: 4 },
      '/t/src/sock': 'other',
    });
    const r = await scanTree('/t', { fs });
    expect(r.files).toEqual(['a.txt', 'src/b.txt']);
    expect(r.manifest.stats.excludedReasons).toEqual({ symlink: 2, special_file: 3 });
    expect(r.manifest.stats.excludedCount).toBe(5);
    expect(calls.hashed.sort()).toEqual(['/t/a.txt', '/t/src/b.txt']);
    // A symlink to a directory must not be walked.
    expect(calls.readdir).not.toContain('/t/dirlink');
  });

  it('does not walk into excluded folders', async () => {
    const { fs, calls } = fakeFs({
      '/t/ok.txt': { file: 1 },
      '/t/node_modules': 'dir',
      '/t/node_modules/x.js': { file: 1 },
      '/t/.git': 'dir',
      '/t/.git/HEAD': { file: 1 },
    });
    const r = await scanTree('/t', { fs });
    expect(r.files).toEqual(['ok.txt']);
    expect(calls.readdir).toEqual(['/t']);
  });

  it('rejects too many files (limit override)', async () => {
    const { fs } = fakeFs({ '/t/a': { file: 1 }, '/t/b': { file: 1 }, '/t/c': { file: 1 } });
    const r = await scanTree('/t', { fs, limits: { maxFiles: 2 } });
    expect(r.manifest.status).toBe('rejected');
    expect(r.manifest.rejection?.code).toBe('too_many_files');
    expect(r.manifest.files).toEqual([]);
    expect(r.files).toEqual([]);
  });

  it('caps raw entries (skipped entries count) so a link-flood cannot hang the walk', async () => {
    const tree: Record<string, Node> = {};
    for (let i = 0; i < 25; i++) tree[`/t/l${i}`] = 'symlink';
    tree['/t/a.txt'] = { file: 1 };
    const { fs } = fakeFs(tree);
    const r = await scanTree('/t', { fs, limits: { maxFiles: 2 } }); // raw cap = 20
    expect(r.manifest.rejection?.code).toBe('too_many_files');
  });

  it('rejects a file over the per-file limit using the declared size', async () => {
    const { fs, calls } = fakeFs({ '/t/big.bin': { file: INGEST_LIMITS.maxFileBytes + 1 } });
    const r = await scanTree('/t', { fs });
    expect(r.manifest.rejection?.code).toBe('file_too_large');
    expect(r.manifest.rejection?.entry).toBe('big.bin');
    expect(calls.hashed).toEqual([]); // rejected before reading any byte
  });

  it('rejects a file that grows past the limit while it is read (declared size lied)', async () => {
    const { fs } = fakeFs(
      { '/t/liar.bin': { file: 10 } },
      () => {
        throw new TreeLimitError({ code: 'file_too_large', detail: 'A file is larger than 50 MB.', entry: 'liar.bin' });
      },
    );
    const r = await scanTree('/t', { fs });
    expect(r.manifest.rejection?.code).toBe('file_too_large');
  });

  it('rejects when the real hashed total exceeds the limit even if declared sizes fit', async () => {
    const { fs } = fakeFs(
      { '/t/a': { file: 5 }, '/t/b': { file: 5 } },
      (p) => ({ sha256: sha(p), size: 8 }), // real size is larger than lstat said
    );
    const r = await scanTree('/t', { fs, limits: { maxUncompressedBytes: 12 } });
    expect(r.manifest.rejection?.code).toBe('uncompressed_too_large');
  });

  it('rejects declared totals over the limit', async () => {
    const { fs } = fakeFs({ '/t/a': { file: 8 }, '/t/b': { file: 8 } });
    const r = await scanTree('/t', { fs, limits: { maxUncompressedBytes: 12 } });
    expect(r.manifest.rejection?.code).toBe('uncompressed_too_large');
  });

  it('applies depth and length limits to folders and files', async () => {
    const deep = Array.from({ length: 5 }, (_, i) => `d${i}`);
    const tree: Record<string, Node> = {};
    let p = '/t';
    for (const d of deep) {
      p += `/${d}`;
      tree[p] = 'dir';
    }
    tree[`${p}/f.txt`] = { file: 1 };
    const r1 = await scanTree('/t', { fs: fakeFs(tree).fs, limits: { maxPathDepth: 4 } });
    expect(r1.manifest.rejection?.code).toBe('path_too_deep');

    const r2 = await scanTree('/t', { fs: fakeFs({ [`/t/${'n'.repeat(30)}`]: { file: 1 } }).fs, limits: { maxNameLength: 20 } });
    expect(r2.manifest.rejection?.code).toBe('path_too_long');
  });

  it('rejects names that differ only by case, and a file that is also a folder', async () => {
    const r1 = await scanTree('/t', { fs: fakeFs({ '/t/Readme.md': { file: 1 }, '/t/README.md': { file: 1 } }).fs });
    expect(r1.manifest.rejection?.code).toBe('name_collision');
    // 'a' as a file and 'a' as a folder cannot both exist on a real FS, but the check is by key, so model the
    // case-fold variant: file 'A' and folder 'a'.
    const r2 = await scanTree('/t', { fs: fakeFs({ '/t/A': { file: 1 }, '/t/a': 'dir', '/t/a/x': { file: 1 } }).fs });
    expect(r2.manifest.rejection?.code).toBe('name_collision');
  });

  it('rejects Windows-unsafe and control-character names like the ZIP validator', async () => {
    const win = await scanTree('/t', { fs: fakeFs({ '/t/aux.txt': { file: 1 } }).fs });
    expect(win.manifest.rejection?.code).toBe('invalid_filename');
    const ctl = await scanTree('/t', { fs: fakeFs({ '/t/bad\u0007name': { file: 1 } }).fs });
    expect(ctl.manifest.rejection?.code).toBe('invalid_filename');
    // The entry shown to people has the control character replaced.
    expect(ctl.manifest.rejection?.entry).toBe('bad?name');
    // A backslash cannot occur in a real Windows file name and path.join turns it into a separator there,
    // so this POSIX-only case is modelled only where the path separator is '/'.
    if (sep === '/') {
      const bs = await scanTree('/t', { fs: fakeFs({ '/t/a\\b': { file: 1 } }).fs });
      expect(bs.manifest.rejection?.code).toBe('invalid_filename');
    }
  });

  it('propagates filesystem errors of our own side instead of reporting a rejection', async () => {
    const fs: TreeFs = {
      readdir: async () => {
        throw new Error('EACCES');
      },
      lstat: vi.fn(),
      hashFile: vi.fn(),
    };
    await expect(scanTree('/t', { fs })).rejects.toThrow('EACCES');
  });
});

describe('packAcceptedFiles', () => {
  it('packs only the listed regular files, including names that start with @', async () => {
    await put('keep/a.txt', 'a');
    await put('@odd.txt', 'odd');
    await put('node_modules/x.js', 'not listed');
    const dest = join(root, '..', `pack-${Date.now()}.tar.gz`);
    try {
      await packAcceptedFiles(root, dest, ['keep/a.txt', '@odd.txt']);
      const names: string[] = [];
      await tar.list({ file: dest, onReadEntry: (e) => names.push(e.path) });
      expect(names.map((n) => n.replace(/^\.\//, '')).sort()).toEqual(['@odd.txt', 'keep/a.txt']);
    } finally {
      await rm(dest, { force: true });
    }
  });
});
