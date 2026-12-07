import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { IngestManifestSchema } from '../../packages/shared/src/ingest';
import { cleanupAll, normalProject, writeYazlZip, type FileSpec } from './src/builders';
import { HOSTILE_CASES } from './src/cases';
import { runCase } from './src/harness';

afterAll(cleanupAll);

describe('hostile archives are rejected safely', () => {
  it.each(HOSTILE_CASES.map((c) => [c.name, c] as const))('%s', async (_name, c) => {
    const r = await runCase(c.name, c.build, c.limits);

    // Never throws for hostile input; always a schema-valid rejected manifest.
    expect(() => IngestManifestSchema.parse(r.manifest)).not.toThrow();
    expect(r.manifest.status).toBe('rejected');
    const wanted = Array.isArray(c.expect) ? c.expect : [c.expect];
    expect(wanted).toContain(r.manifest.rejection?.code);

    // A rejected archive leaves nothing behind in outDir...
    expect(r.outDirAfter).toEqual([]);
    // ...and nothing was written anywhere else under the temp root (../ escapes, scratch files).
    expect(r.outsideAfter).toEqual(r.outsideBefore);
  });
});

describe('accepted archives', () => {
  it('accepts a normal project and writes the files under outDir', async () => {
    const project = normalProject();
    const r = await runCase('ok', (p) => writeYazlZip(p, project));
    expect(r.manifest.status).toBe('accepted');
    expect(r.manifest.rejection).toBeUndefined();
    expect(r.manifest.stats.fileCount).toBe(project.length);
    expect(r.manifest.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(r.outsideAfter).toEqual(r.outsideBefore);

    const manifestPaths = r.manifest.files.map((f) => f.path).sort();
    expect(manifestPaths).toEqual(project.map((f) => f.path).sort());
    for (const f of project) {
      const bytes = Buffer.isBuffer(f.content) ? f.content : Buffer.from(f.content);
      const onDisk = readFileSync(join(r.outDir, ...f.path.split('/')));
      expect(onDisk.equals(bytes)).toBe(true);
      const entry = r.manifest.files.find((m) => m.path === f.path)!;
      expect(entry.size).toBe(bytes.length);
      expect(entry.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
    }
  });

  it('produces the same contentHash on two runs and regardless of entry order or mtime', async () => {
    const project = normalProject();
    const a = await runCase('hash-a', (p) => writeYazlZip(p, project));
    const b = await runCase('hash-b', (p) => writeYazlZip(p, project));
    const reordered: FileSpec[] = [...project].reverse().map((f) => ({ ...f, mtime: new Date(Date.UTC(2020, 5, 15)) }));
    const c = await runCase('hash-c', (p) => writeYazlZip(p, reordered));

    for (const r of [a, b, c]) expect(r.manifest.status).toBe('accepted');
    expect(b.manifest.contentHash).toBe(a.manifest.contentHash);
    expect(c.manifest.contentHash).toBe(a.manifest.contentHash);
  });

  it('changes the contentHash when one byte of content changes', async () => {
    const project = normalProject();
    const changed = project.map((f) => (f.path === 'README.md' ? { ...f, content: '# Demo!\n' } : f));
    const a = await runCase('hash-d', (p) => writeYazlZip(p, project));
    const b = await runCase('hash-e', (p) => writeYazlZip(p, changed));
    expect(b.manifest.contentHash).not.toBe(a.manifest.contentHash);
  });

  it('excludes node_modules and .git, counts them, and does not write them', async () => {
    const files: FileSpec[] = [
      { path: 'src/main.ts', content: 'export {};\n' },
      { path: 'package.json', content: '{}\n' },
      { path: 'node_modules/left-pad/index.js', content: 'module.exports = 1;\n' },
      { path: 'node_modules/left-pad/package.json', content: '{}\n' },
      { path: '.git/config', content: '[core]\n' },
      { path: '.git/HEAD', content: 'ref: refs/heads/main\n' },
    ];
    const r = await runCase('excludes', (p) => writeYazlZip(p, files));
    expect(r.manifest.status).toBe('accepted');

    expect(r.manifest.files.map((f) => f.path).sort()).toEqual(['package.json', 'src/main.ts']);
    expect(r.manifest.stats.fileCount).toBe(2);
    expect(r.manifest.stats.excludedCount).toBeGreaterThanOrEqual(2);
    expect(Object.keys(r.manifest.stats.excludedReasons).length).toBeGreaterThan(0);
    expect(existsSync(join(r.outDir, 'node_modules'))).toBe(false);
    expect(existsSync(join(r.outDir, '.git'))).toBe(false);
    expect(existsSync(join(r.outDir, 'src', 'main.ts'))).toBe(true);
  });
});
