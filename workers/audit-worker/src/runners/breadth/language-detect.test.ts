// Written, NOT run (build-only phase). Vitest.
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { breadthApplicability, breadthLanguageOfFile, scanBreadth } from './language-detect.js';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'breadth-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('breadthLanguageOfFile', () => {
  it('knows java, go and python, and skips Go test files and dotfiles', () => {
    expect(breadthLanguageOfFile('App.java')).toBe('java');
    expect(breadthLanguageOfFile('main.go')).toBe('go');
    expect(breadthLanguageOfFile('app.PY')).toBe('python');
    expect(breadthLanguageOfFile('main_test.go')).toBeNull();
    expect(breadthLanguageOfFile('.java')).toBeNull();
    expect(breadthLanguageOfFile('README.md')).toBeNull();
  });
});

describe('scanBreadth', () => {
  it('counts languages and detects Spring from a build file', async () => {
    await mkdir(join(dir, 'src/main/java'), { recursive: true });
    await writeFile(join(dir, 'src/main/java/App.java'), 'class App {}');
    await writeFile(join(dir, 'pom.xml'), '<project><parent><artifactId>spring-boot-starter-parent</artifactId></parent></project>');
    await writeFile(join(dir, 'go.mod'), 'module example.test/x\n');
    await writeFile(join(dir, 'main.go'), 'package main');
    await writeFile(join(dir, 'main_test.go'), 'package main');
    const s = await scanBreadth(dir);
    expect(s.counts).toEqual({ java: 1, go: 1 });
    expect(s.spring).toBe(true);
    expect(s.goModule).toBe(true);
    expect(s.truncated).toBe(false);
  });

  it('does not claim Spring for a plain Maven project, and ignores vendor/ and target/', async () => {
    await writeFile(join(dir, 'pom.xml'), '<project><artifactId>plain</artifactId></project>');
    await mkdir(join(dir, 'vendor'));
    await writeFile(join(dir, 'vendor/x.go'), 'package x');
    await mkdir(join(dir, 'target'));
    await writeFile(join(dir, 'target/Gen.java'), 'class Gen {}');
    const s = await scanBreadth(dir);
    expect(s.spring).toBe(false);
    expect(s.counts).toEqual({});
  });

  it('does not follow symlinks', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'breadth-out-'));
    try {
      await writeFile(join(outside, 'Secret.java'), 'class S {}');
      await symlink(outside, join(dir, 'link')).catch(() => undefined); // may be refused on Windows without rights
      const s = await scanBreadth(dir);
      expect(s.counts.java ?? 0).toBe(0);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it('marks the result truncated at the entry cap, and a truncated empty scan stays applicable', async () => {
    for (let i = 0; i < 10; i++) await writeFile(join(dir, `f${i}.txt`), 'x');
    const s = await scanBreadth(dir, { maxEntries: 3, maxDepth: 4, maxManifestBytes: 1024 });
    expect(s.truncated).toBe(true);
    expect(breadthApplicability(s)).toMatchObject({ applicable: true });
  });
});

describe('breadthApplicability', () => {
  it('is not applicable only for a complete walk with no Java or Go', async () => {
    await writeFile(join(dir, 'app.py'), 'print(1)');
    const a = breadthApplicability(await scanBreadth(dir));
    expect(a).toMatchObject({ applicable: false, reasonCode: 'no_java_or_go_source' });
  });

  it('is applicable and lists the languages when Java or Go exists', async () => {
    await writeFile(join(dir, 'main.go'), 'package main');
    expect(breadthApplicability(await scanBreadth(dir))).toEqual({ applicable: true, languages: ['go'] });
  });
});
