import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dirFs } from './dirfs.js';

let root: string;
let outside: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'dirfs-root-'));
  outside = await mkdtemp(path.join(os.tmpdir(), 'dirfs-out-'));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
  await rm(outside, { recursive: true, force: true });
});

/** Symlink creation can be refused on Windows without privileges; skip those cases then. */
async function trySymlink(target: string, link: string, type?: 'dir' | 'file'): Promise<boolean> {
  try {
    await symlink(target, link, type);
    return true;
  } catch {
    return false;
  }
}

describe('dirFs', () => {
  it('lists files with forward-slash relative paths and skips ignored dirs', async () => {
    await mkdir(path.join(root, 'src'));
    await mkdir(path.join(root, 'node_modules/x'), { recursive: true });
    await mkdir(path.join(root, '.git'));
    await writeFile(path.join(root, 'src/a.js'), 'x');
    await writeFile(path.join(root, 'node_modules/x/i.js'), 'x');
    await writeFile(path.join(root, '.git/HEAD'), 'x');
    await writeFile(path.join(root, 'b.py'), 'x');
    const fs = dirFs(root);
    const files = await fs.listFiles();
    expect(files.map((f) => f.path)).toEqual(['b.py', 'src/a.js']);
    expect(fs.skippedCount?.()).toBe(2);
  });

  it('does not follow symlinked files or directories', async () => {
    await writeFile(path.join(outside, 'secret.txt'), 'top secret');
    await writeFile(path.join(root, 'real.txt'), 'ok');
    const fileLink = await trySymlink(path.join(outside, 'secret.txt'), path.join(root, 'link.txt'), 'file');
    const dirLink = await trySymlink(outside, path.join(root, 'linkdir'), 'dir');
    const fs = dirFs(root);
    const files = (await fs.listFiles()).map((f) => f.path);
    expect(files).toEqual(['real.txt']);
    if (fileLink) expect(await fs.readText('link.txt', 100)).toBeNull();
    if (dirLink) expect(await fs.readText('linkdir/secret.txt', 100)).toBeNull();
  });

  it('refuses paths escaping the root', async () => {
    await writeFile(path.join(outside, 'secret.txt'), 'top secret');
    const fs = dirFs(root);
    const rel = path.relative(root, path.join(outside, 'secret.txt')).replace(/\\/g, '/');
    expect(await fs.readText(rel, 100)).toBeNull();
    expect(await fs.readText('../x', 100)).toBeNull();
    expect(await fs.readText('a/../../x', 100)).toBeNull();
    expect(await fs.readText(path.join(outside, 'secret.txt'), 100)).toBeNull();
    expect(await fs.readText('', 100)).toBeNull();
  });

  it('caps the number of files listed', async () => {
    for (let i = 0; i < 10; i++) await writeFile(path.join(root, `f${i}.js`), 'x');
    const fs = dirFs(root, { maxFiles: 3 });
    expect(await fs.listFiles()).toHaveLength(3);
    expect(fs.skippedCount?.()).toBeGreaterThanOrEqual(7);
  });

  it('caps per-file reads and returns null for binary or missing files', async () => {
    await writeFile(path.join(root, 'big.txt'), 'a'.repeat(5000));
    await writeFile(path.join(root, 'bin.dat'), Buffer.from([1, 2, 0, 3]));
    const fs = dirFs(root, { maxReadBytes: 1000 });
    expect(await fs.readText('big.txt', 999999)).toHaveLength(1000);
    expect(await fs.readText('big.txt', 10)).toHaveLength(10);
    expect(await fs.readText('bin.dat', 100)).toBeNull();
    expect(await fs.readText('missing.txt', 100)).toBeNull();
  });
});
