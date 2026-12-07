// Tests for workers/audit-worker/src/jobs/verify-fix.ts (written, NOT run by the builder).
// PLACEMENT: copy to workers/audit-worker/src/jobs/verify-fix.test.ts on integration (vitest, same as audit-run.test.ts).
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fingerprintFinding, type FindingsIngestRequest, type VerificationResultRequest, type VerifyFixJobSpec } from '@audit/shared';
import type { ModuleRunner } from '../runner.js';
import { capturingClient, fingerprintsOf, runVerifyFix, writePatchedFiles, type PatchedTestRunner, type VerifyFixApi } from './verify-fix.js';

const PATCH = '33333333-3333-4333-8333-333333333333';
const ORG = '11111111-1111-4111-8111-111111111111';
const SNAP = '44444444-4444-4444-8444-444444444444';
const RUN = '66666666-6666-4666-8666-666666666666';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'vf-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const finding = (over: Record<string, unknown> = {}) => ({ scanner: 's', scannerVersion: '1', ruleId: 'r1', moduleId: '01', title: 't', severity: 'high', confidence: 'likely', file: 'src/a.js', line: 1, ...over });
const batch = (findings: unknown[], moduleId = '01'): FindingsIngestRequest => ({ moduleId, scanner: 's', scannerVersion: '1', findings }) as unknown as FindingsIngestRequest;
const fp = (ruleId: string, file: string, idx = 0, moduleId = '01') => fingerprintFinding({ moduleId, ruleId, file, package: null, occurrenceIndex: idx });

describe('writePatchedFiles', () => {
  it('writes inside the workspace, creating directories', async () => {
    await writePatchedFiles(dir, [{ path: 'src/deep/a.js', content: 'x\n' }]);
    expect(await readFile(join(dir, 'src/deep/a.js'), 'utf8')).toBe('x\n');
  });
  it('refuses traversal', async () => {
    await expect(writePatchedFiles(dir, [{ path: '../escape.js', content: 'x' }])).rejects.toThrow(/escapes/);
  });
  it('refuses to write through a symlinked directory', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'outside-'));
    try {
      await symlink(outside, join(dir, 'link'), 'dir');
    } catch {
      return; // symlinks need privileges on some Windows setups: nothing to assert there
    }
    await expect(writePatchedFiles(dir, [{ path: 'link/a.js', content: 'x' }])).rejects.toThrow(/symlink/);
    await rm(outside, { recursive: true, force: true });
  });
});

describe('capturingClient', () => {
  it('captures findings and discards every other post (nothing can reach real tables)', async () => {
    const sink: FindingsIngestRequest[] = [];
    const c = capturingClient(sink);
    expect(await c.postFindings('x', batch([finding()]))).toEqual({ inserted: 0 });
    await c.postDependencies('x', {} as never);
    await c.postArtifact('x', {} as never);
    expect(sink).toHaveLength(1);
    await expect(c.getRunSpec('x')).rejects.toThrow();
  });
});

describe('fingerprintsOf mirrors the API promotion grouping', () => {
  it('numbers repeated (module, rule, file) occurrences', () => {
    const set = fingerprintsOf([batch([finding(), finding(), finding({ file: 'src/b.js' })])]);
    expect(set).toEqual(new Set([fp('r1', 'src/a.js', 0), fp('r1', 'src/a.js', 1), fp('r1', 'src/b.js', 0)]));
  });
});

describe('runVerifyFix', () => {
  const spec = (over: Partial<VerifyFixJobSpec> = {}): VerifyFixJobSpec => ({
    patchId: PATCH,
    findingFingerprint: fp('r1', 'src/a.js'),
    findingModuleId: '01',
    snapshotObjectKey: 'tenants/o/snapshots/x.tar.gz',
    files: [{ path: 'src/a.js', content: 'patched\n' }],
    baselineFingerprints: [fp('r1', 'src/a.js'), fp('r2', 'src/c.js')],
    moduleIds: ['01', '06'],
    ...over,
  });

  function harness(o: { spec?: VerifyFixJobSpec; emit?: Record<string, unknown[]>; outcome?: Record<string, 'completed' | 'not_assessed'>; tests?: PatchedTestRunner }) {
    const posted: VerificationResultRequest[] = [];
    const cleanup = vi.fn(async () => undefined);
    const api: VerifyFixApi = { getJob: async () => o.spec ?? spec(), postVerification: async (_id, body) => void posted.push(body) };
    const runners = new Map<string, ModuleRunner>();
    const getRunner = (id: string): ModuleRunner => {
      if (!runners.has(id)) {
        runners.set(id, {
          moduleId: id,
          run: async (ctx) => {
            const emit = o.emit?.[id] ?? [];
            if (emit.length) await ctx.api.postFindings(ctx.auditId, batch(emit, id));
            return { outcome: o.outcome?.[id] ?? 'completed' };
          },
        });
      }
      return runners.get(id)!;
    };
    const ws = { get: async () => dir, cleanup };
    return { posted, cleanup, run: (modeB: boolean) => runVerifyFix({ patchId: PATCH, orgId: ORG, snapshotId: SNAP, modeB }, { api, createWorkspace: () => ws, getRunner, tests: o.tests, newId: () => RUN }) };
  }

  it('finding gone, nothing new => facts say so; tests not run when Mode B is off (and the injected runner is NOT called)', async () => {
    const tests: PatchedTestRunner = { run: vi.fn(async () => ({ status: 'passed' as const, total: 5, failed: 0, runId: RUN })) };
    const h = harness({ emit: { '01': [finding({ ruleId: 'r2', file: 'src/c.js' })] }, tests });
    const r = await h.run(false);
    expect(r).toMatchObject({ rescanCompleted: true, rescanRunId: RUN, findingPresent: false, newFindingsCount: 0, testsStatus: 'not_run', modeBUsed: false });
    expect(tests.run).not.toHaveBeenCalled();
    expect(h.posted).toHaveLength(1);
    expect(await readFile(join(dir, 'src/a.js'), 'utf8')).toBe('patched\n');
    expect(h.cleanup).toHaveBeenCalled(); // patched copy always removed
  });

  it('finding still reported => findingPresent true', async () => {
    const h = harness({ emit: { '01': [finding()] } });
    expect((await h.run(false)).findingPresent).toBe(true);
  });

  it('a finding unknown to the baseline counts as new', async () => {
    const h = harness({ emit: { '06': [finding({ ruleId: 'new-secret', moduleId: '06' })] } });
    expect((await h.run(false)).newFindingsCount).toBe(1);
  });

  it('a module that is not_assessed means no claim: rescanCompleted false and no re-scan id', async () => {
    const h = harness({ outcome: { '06': 'not_assessed' } });
    const r = await h.run(false);
    expect(r).toMatchObject({ rescanCompleted: false, rescanRunId: null });
  });

  it('a runner that throws means no claim and the job still reports', async () => {
    const posted: VerificationResultRequest[] = [];
    const api: VerifyFixApi = { getJob: async () => spec(), postVerification: async (_i, b) => void posted.push(b) };
    const bad: ModuleRunner = { moduleId: '01', run: async () => { throw new Error('boom with /secret/path'); } };
    const r = await runVerifyFix({ patchId: PATCH, orgId: ORG, snapshotId: SNAP, modeB: false }, { api, createWorkspace: () => ({ get: async () => dir, cleanup: async () => undefined }), getRunner: () => bad });
    expect(r.rescanCompleted).toBe(false);
    expect(posted).toHaveLength(1);
  });

  it('Mode B: baseline tests run BEFORE the patch is written, patched tests after; counts are reported', async () => {
    await mkdir(join(dir, 'src'), { recursive: true });
    await writeFile(join(dir, 'src/a.js'), 'original\n');
    const seen: string[] = [];
    const tests: PatchedTestRunner = {
      run: async (d) => {
        seen.push(await readFile(join(d, 'src/a.js'), 'utf8'));
        return { status: 'passed', total: 7, failed: 0, runId: RUN };
      },
    };
    const h = harness({ emit: {}, tests });
    const r = await h.run(true);
    expect(seen).toEqual(['original\n', 'patched\n']);
    expect(r).toMatchObject({ testsStatus: 'passed', testsTotal: 7, testsFailed: 0, baselineTestsPassed: true, modeBUsed: true, sandboxRunId: RUN });
  });

  it('Mode B requested but no test runner injected => tests "unavailable", never "passed"', async () => {
    const h = harness({});
    expect(await h.run(true)).toMatchObject({ testsStatus: 'unavailable', modeBUsed: false });
  });

  it('the result never carries an outcome field (the API decides)', async () => {
    const r = await harness({}).run(false);
    expect(Object.keys(r)).not.toContain('outcome');
  });
});
