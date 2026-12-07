// WRITTEN, NOT RUN.
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { classifyFile, decideApplicability, scanT2Coverage, unassessedLanguages, type T2LanguageCoverage } from './language-coverage.js';

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 't2-cov-test-'));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const cov = (over: Partial<T2LanguageCoverage> = {}): T2LanguageCoverage => ({
  supported: {},
  supportedTotal: 0,
  unsupported: {},
  unsupportedTotal: 0,
  truncated: false,
  ...over,
});

describe('classifyFile', () => {
  it('splits supported and known-unsupported, ignores the rest and .d.ts', () => {
    expect(classifyFile('a.ts')).toEqual({ supported: 'typescript' });
    expect(classifyFile('a.PY')).toEqual({ supported: 'python' });
    expect(classifyFile('main.go')).toEqual({ unsupported: 'go' });
    expect(classifyFile('App.vue')).toEqual({ unsupported: 'vue' });
    expect(classifyFile('types.d.ts')).toEqual({});
    expect(classifyFile('README.md')).toEqual({});
    expect(classifyFile('.js')).toEqual({});
  });
});

describe('decideApplicability', () => {
  it('runs when any supported file exists', () => {
    expect(decideApplicability(cov({ supportedTotal: 1, supported: { python: 1 } }))).toEqual({ kind: 'run' });
  });
  it('only other languages: not_assessed, naming them', () => {
    const d = decideApplicability(cov({ unsupported: { go: 3, java: 1 }, unsupportedTotal: 4 }));
    expect(d).toMatchObject({ kind: 'not_assessed', reasonCode: 'language_not_supported' });
    expect((d as { reason: string }).reason).toContain('go, java');
  });
  it('nothing at all and complete walk: not_applicable', () => {
    expect(decideApplicability(cov())).toMatchObject({ kind: 'not_applicable', reasonCode: 'no_source_files' });
  });
  it('nothing found but truncated: run (absence not proven)', () => {
    expect(decideApplicability(cov({ truncated: true }))).toEqual({ kind: 'run' });
  });
  it('unassessedLanguages is sorted', () => {
    expect(unassessedLanguages(cov({ unsupported: { rust: 1, go: 2 } }))).toEqual(['go', 'rust']);
  });
});

describe('scanT2Coverage', () => {
  it('counts files, skips node_modules, never follows symlinks', async () => {
    await mkdir(join(root, 'src'));
    await mkdir(join(root, 'node_modules', 'x'), { recursive: true });
    await writeFile(join(root, 'src', 'a.ts'), '');
    await writeFile(join(root, 'src', 'b.py'), '');
    await writeFile(join(root, 'src', 'c.go'), '');
    await writeFile(join(root, 'node_modules', 'x', 'd.js'), '');
    try {
      await symlink(join(root, 'src'), join(root, 'link'), 'dir');
    } catch {
      /* symlinks may need privileges on Windows: the assertion below still holds */
    }
    const c = await scanT2Coverage(root);
    expect(c.supported).toEqual({ typescript: 1, python: 1 });
    expect(c.unsupported).toEqual({ go: 1 });
    expect(c.truncated).toBe(false);
  });
  it('marks truncated when the entry cap is hit', async () => {
    for (let i = 0; i < 5; i++) await writeFile(join(root, `f${i}.ts`), '');
    const c = await scanT2Coverage(root, { maxEntries: 3, maxDepth: 5 });
    expect(c.truncated).toBe(true);
  });
});
