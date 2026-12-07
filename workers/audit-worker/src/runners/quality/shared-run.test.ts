import { mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ApiClient } from '../../api-client.js';
import { ModuleError, type ModuleRunContext } from '../../runner.js';
import { ContainerError, type RunScannerOpts } from '../../sandbox/container.js';
import {
  applicabilityResult,
  obtainQualityReports,
  qualityRunCacheSize,
  resetQualityRunCache,
  type SharedRunDeps,
} from './shared-run.js';

let tmpRoot: string;
beforeEach(async () => {
  tmpRoot = await mkdtemp(join(tmpdir(), 'quality-shared-test-'));
  resetQualityRunCache();
});
afterEach(async () => {
  resetQualityRunCache();
  await rm(tmpRoot, { recursive: true, force: true });
});

function ctxFor(auditId = 'audit-1', signal: AbortSignal = new AbortController().signal): ModuleRunContext {
  return {
    auditId,
    orgId: 'org-1',
    workspaceDir: async () => '/scan',
    signal,
    report: () => undefined,
    api: {} as unknown as ApiClient,
  };
}

function makeDeps(over: Partial<SharedRunDeps> = {}) {
  const runs: RunScannerOpts[] = [];
  const deps: SharedRunDeps = {
    loadConfig: () => ({ AUDIT_TMP_DIR: tmpRoot, DOCKER_BIN: 'docker', SCANNER_IMAGE_QUALITY: 'audit-scanner-quality:local' }),
    imageExists: async () => true,
    getImageLabel: async () => '1.2.3',
    runContainer: async (o) => {
      runs.push(o);
      await writeFile(join(o.outDir, 'quality.json'), '{"q":1}');
      await writeFile(join(o.outDir, 'architecture.json'), '{"a":1}');
      return { exitCode: 0, durationMs: 7, stderrTail: '' };
    },
    cacheTtlMs: 60_000,
    ...over,
  };
  return { deps, runs };
}

const kindOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e instanceof ModuleError ? { kind: e.kind, message: e.message } : { kind: 'not-a-module-error', message: String(e) };
  }
  return null;
};

describe('obtainQualityReports', () => {
  it('runs the container once for both modules (sequential)', async () => {
    const { deps, runs } = makeDeps();
    const a = await obtainQualityReports(ctxFor(), '/scan', '09', deps);
    const b = await obtainQualityReports(ctxFor(), '/scan', '10', deps);
    expect(runs).toHaveLength(1);
    expect(a).toMatchObject({ quality: '{"q":1}', architecture: '{"a":1}', scannerVersion: '1.2.3', fromCache: false });
    expect(b).toMatchObject({ quality: '{"q":1}', architecture: '{"a":1}', fromCache: true });
    expect(qualityRunCacheSize()).toBe(0); // released after both consumers
  });

  it('runs the container once when both modules start concurrently', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { deps, runs } = makeDeps({
      runContainer: async (o) => {
        runs.push(o);
        await gate;
        await writeFile(join(o.outDir, 'quality.json'), '{}');
        await writeFile(join(o.outDir, 'architecture.json'), '{}');
        return { exitCode: 0, durationMs: 1, stderrTail: '' };
      },
    });
    const p1 = obtainQualityReports(ctxFor(), '/scan', '09', deps);
    const p2 = obtainQualityReports(ctxFor(), '/scan', '10', deps);
    release();
    await Promise.all([p1, p2]);
    expect(runs).toHaveLength(1);
  });

  it('does not share across audits or workspaces', async () => {
    const { deps, runs } = makeDeps();
    await obtainQualityReports(ctxFor('audit-1'), '/scan', '09', deps);
    await obtainQualityReports(ctxFor('audit-2'), '/scan', '10', deps);
    expect(runs).toHaveLength(2);
  });

  it('forgets an entry after the TTL, so a lone module leaks nothing and a late second module re-runs', async () => {
    const { deps, runs } = makeDeps({ cacheTtlMs: 200 });
    await obtainQualityReports(ctxFor(), '/scan', '09', deps);
    expect(qualityRunCacheSize()).toBe(1);
    await new Promise((r) => setTimeout(r, 400));
    expect(qualityRunCacheSize()).toBe(0);
    await obtainQualityReports(ctxFor(), '/scan', '10', deps);
    expect(runs).toHaveLength(2);
  });

  it('falls back to its own run when the other module run failed', async () => {
    let n = 0;
    const { deps, runs } = makeDeps({
      runContainer: async (o) => {
        runs.push(o);
        if (++n === 1) throw new ContainerError('aborted', 'x');
        await writeFile(join(o.outDir, 'quality.json'), '{}');
        await writeFile(join(o.outDir, 'architecture.json'), '{}');
        return { exitCode: 0, durationMs: 1, stderrTail: '' };
      },
    });
    const first = obtainQualityReports(ctxFor(), '/scan', '09', deps);
    const second = obtainQualityReports(ctxFor(), '/scan', '10', deps);
    expect(await kindOf(first)).toMatchObject({ kind: 'tool' });
    const r = await second;
    expect(r.fromCache).toBe(false);
    expect(runs).toHaveLength(2);
  });

  it('a repeated call by the same module runs again (orchestrator retry)', async () => {
    const { deps, runs } = makeDeps();
    await obtainQualityReports(ctxFor(), '/scan', '09', deps);
    await obtainQualityReports(ctxFor(), '/scan', '09', deps);
    expect(runs).toHaveLength(2);
  });

  it('removes its job dir and never leaves the out dir behind', async () => {
    const { deps } = makeDeps();
    await obtainQualityReports(ctxFor(), '/scan', '09', deps);
    expect(await readdir(tmpRoot)).toEqual([]);
  });

  it('removes its job dir when the container fails', async () => {
    const { deps } = makeDeps({ runContainer: async () => ({ exitCode: 2, durationMs: 1, stderrTail: 'boom' }) });
    expect(await kindOf(obtainQualityReports(ctxFor(), '/scan', '09', deps))).toEqual({
      kind: 'tool',
      message: 'Scanner exited with code 2',
    });
    expect(await readdir(tmpRoot)).toEqual([]);
    expect(qualityRunCacheSize()).toBe(0);
  });

  it('maps docker trouble to infra and a missing image to tool', async () => {
    const infra = makeDeps({ runContainer: async () => { throw new ContainerError('unreachable', 'x'); } });
    expect(await kindOf(obtainQualityReports(ctxFor(), '/scan', '09', infra.deps))).toMatchObject({ kind: 'infra' });
    const timeout = makeDeps({ runContainer: async () => { throw new ContainerError('timeout', 'x'); } });
    expect(await kindOf(obtainQualityReports(ctxFor(), '/scan', '09', timeout.deps))).toMatchObject({ kind: 'timeout' });
    const noImage = makeDeps({ imageExists: async () => false });
    expect(await kindOf(obtainQualityReports(ctxFor(), '/scan', '09', noImage.deps))).toEqual({
      kind: 'tool',
      message: 'Scanner image not built',
    });
    const unreachable = makeDeps({ runContainer: async () => ({ exitCode: 125, durationMs: 1, stderrTail: 'Cannot connect to the Docker daemon' }) });
    expect(await kindOf(obtainQualityReports(ctxFor(), '/scan', '09', unreachable.deps))).toMatchObject({ kind: 'infra' });
  });

  it('returns null for a report the container did not write', async () => {
    const { deps } = makeDeps({
      runContainer: async (o) => {
        await writeFile(join(o.outDir, 'quality.json'), '{}');
        return { exitCode: 0, durationMs: 1, stderrTail: '' };
      },
    });
    const r = await obtainQualityReports(ctxFor(), '/scan', '09', deps);
    expect(r.quality).toBe('{}');
    expect(r.architecture).toBeNull();
  });

  it('does not follow a symlinked report (would read a host file)', async () => {
    const secretFile = join(tmpRoot, 'host-secret.txt');
    await writeFile(secretFile, 'FAKE-HOST-FILE-CONTENT');
    const { deps } = makeDeps({
      runContainer: async (o) => {
        try {
          await symlink(secretFile, join(o.outDir, 'quality.json'));
        } catch {
          // Symlink creation can need privileges on Windows: then the test cannot prove anything.
          await writeFile(join(o.outDir, 'quality.json'), 'SKIPPED');
        }
        return { exitCode: 0, durationMs: 1, stderrTail: '' };
      },
    });
    const r = await obtainQualityReports(ctxFor(), '/scan', '09', deps);
    expect(r.quality === null || r.quality === 'SKIPPED').toBe(true);
  });

  it('passes the sandbox-relevant options (unique name, workspace, memory)', async () => {
    const { deps, runs } = makeDeps();
    await obtainQualityReports(ctxFor(), '/scan', '10', deps);
    expect(runs[0]).toMatchObject({ image: 'audit-scanner-quality:local', targetDir: '/scan', memory: '2g' });
    expect(runs[0]!.name).toMatch(/^audit-scan-qa-10-[0-9a-f-]{12}$/);
  });
});

describe('applicabilityResult', () => {
  const langs = (counts: Record<string, number>, truncated = false) => {
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    return { counts, total, languages: Object.keys(counts), truncated } as never;
  };
  it('is not_applicable with no source files', () => {
    expect(applicabilityResult(langs({}))).toMatchObject({ outcome: 'not_applicable' });
  });
  it('is not_assessed for Python only, never completed', () => {
    expect(applicabilityResult(langs({ python: 4 }))).toMatchObject({ outcome: 'not_assessed', reasonCode: 'language_not_supported' });
  });
  it('scans JS/TS projects and never concludes "none" from a truncated walk', () => {
    expect(applicabilityResult(langs({ typescript: 1 }))).toBeNull();
    expect(applicabilityResult(langs({}, true))).toBeNull();
    expect(applicabilityResult(langs({ python: 1 }, true))).toBeNull();
  });
});
