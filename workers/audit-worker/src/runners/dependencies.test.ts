import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DependencyIngestRequest, FindingsIngestRequest, NormalizedFinding } from '@audit/shared';
import { ApiError, type ApiClient } from '../api-client.js';
import { ModuleError, type ModuleRunContext } from '../runner.js';
import { ContainerError, type RunScannerOpts } from '../sandbox/container.js';
import { createDependenciesRunner, type DependenciesRunnerDeps } from './dependencies.js';
import { SbomError } from './dependencies/sbom.js';

// Obviously fake package names; none of them may reach the logs.
const PKG_NPM = 'fake-npm-package-zzz';
const PKG_PY = 'fake-py-package-zzz';
const NOW = new Date('2026-12-01T00:00:00.000Z');

const npmOnly = { ecosystems: [{ name: 'npm' as const, manifests: ['package.json'], lockfiles: ['package-lock.json'] }], truncated: false };
const npmAndPy = {
  ecosystems: [
    { name: 'npm' as const, manifests: ['package.json'], lockfiles: ['package-lock.json'] },
    { name: 'pypi' as const, manifests: ['pyproject.toml'], lockfiles: [] as string[] },
  ],
  truncated: false,
};

const inv = (ecosystem: string, name: string, file: string) => ({
  ecosystem,
  name,
  version: '1.0.0',
  relationship: 'direct' as const,
  licenses: ['MIT'],
  file,
});

const finding = (i: number): NormalizedFinding =>
  ({
    scanner: 'trivy',
    scannerVersion: '0.58.1',
    ruleId: `CVE-0000-${i}`,
    moduleId: '05',
    title: `${PKG_NPM} 1.0.0: fake advisory`,
    description: 'fake',
    severity: 'high',
    confidence: 'confirmed',
    file: 'package-lock.json',
    raw: { secretish: 'must-not-be-posted' },
    evidence: { snippet: 'must-not-be-posted', masked: false },
    package: { ecosystem: 'npm', name: PKG_NPM, installedVersion: '1.0.0' },
  }) as unknown as NormalizedFinding;

let tmpRoot: string;
beforeEach(async () => {
  tmpRoot = await mkdtemp(join(tmpdir(), 'deps-runner-test-'));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(tmpRoot, { recursive: true, force: true });
});

function harness(over: Partial<DependenciesRunnerDeps> = {}, apiOver: Partial<ApiClient> = {}, findingCount = 1) {
  const calls: string[] = [];
  const deps_: DependencyIngestRequest[] = [];
  const findingBatches: FindingsIngestRequest[] = [];
  const runCalls: RunScannerOpts[] = [];
  const uploads: { bucket: string; key: string; sizeBytes: number }[] = [];
  const artifacts: unknown[] = [];

  const api = {
    postDependencies: async (_id: string, body: DependencyIngestRequest) => {
      calls.push('dependencies');
      deps_.push(body);
      return { inserted: body.packages.length };
    },
    postFindings: async (_id: string, body: FindingsIngestRequest) => {
      calls.push('findings');
      findingBatches.push(body);
      return { inserted: body.findings.length };
    },
    postArtifact: async (_id: string, body: unknown) => {
      calls.push('artifact');
      artifacts.push(body);
      return { registered: true as const };
    },
    ...apiOver,
  } as unknown as ApiClient;

  const deps: Partial<DependenciesRunnerDeps> = {
    loadConfig: () => ({
      AUDIT_TMP_DIR: tmpRoot,
      SCANNER_IMAGE_GITLEAKS: 'audit-scanner-gitleaks:local',
      DOCKER_BIN: 'docker',
      SCANNER_IMAGE_TRIVY: 'audit-scanner-trivy:local',
      TRIVY_CACHE_DIR: './.cache/trivy-test',
      S3_BUCKET_REPORTS: 'reports',
      SCANNER_IMAGE_SEMGREP: 'audit-scanner-semgrep:local',
      RULES_DIR: './rules/semgrep',
    }),
    findManifests: async () => npmOnly,
    readDbInfo: async () => ({
      present: true,
      updatedAt: '2026-11-29T00:00:00.000Z',
      downloadedAt: '2026-11-30T00:00:00.000Z',
      nextUpdate: null,
      version: 2,
    }),
    imageExists: async () => true,
    getImageLabel: async () => '0.58.1',
    runContainer: async (o) => {
      runCalls.push(o);
      await writeFile(join(o.outDir, 'trivy.json'), '{"Results":[]}');
      return { exitCode: 0, durationMs: 77, stderrTail: '' };
    },
    adapter: { name: 'trivy', moduleId: '05', parse: () => Array.from({ length: findingCount }, (_, i) => finding(i)) },
    parseInventory: () => [inv('npm', PKG_NPM, 'package-lock.json')],
    parseLicenses: () => [],
    ecosystemsFromResults: () => [{ name: 'npm', files: ['package-lock.json'] }],
    validateSbom: async () => ({ sizeBytes: 10, sha256: 'a'.repeat(64) }),
    uploadSbom: async (o) => {
      calls.push('upload');
      uploads.push({ bucket: o.bucket, key: o.key, sizeBytes: o.sizeBytes });
    },
    now: () => NOW,
    ...over,
  };
  const ctx: ModuleRunContext = {
    auditId: 'audit-1',
    orgId: 'org-1',
    workspaceDir: async () => '/scan',
    signal: new AbortController().signal,
    report: () => undefined,
    api,
  };
  return { runner: createDependenciesRunner(deps), ctx, calls, deps_, findingBatches, runCalls, uploads, artifacts };
}

const errOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e instanceof ModuleError ? { kind: e.kind, message: e.message } : { kind: 'not-a-module-error', message: String(e) };
  }
  return null;
};

describe('dependencies runner', () => {
  it('is registered for module 05', () => {
    expect(harness().runner.moduleId).toBe('05');
  });

  it('returns not_applicable (stack_not_applicable) when there is no manifest, without touching docker or the API', async () => {
    const h = harness({ findManifests: async () => ({ ecosystems: [], truncated: false }) });
    const r = await h.runner.run(h.ctx);
    expect(r).toEqual({ outcome: 'not_applicable', reasonCode: 'stack_not_applicable', reason: 'No dependency manifests found' });
    expect(h.runCalls).toHaveLength(0);
    expect(h.calls).toEqual([]);
  });

  it('treats a missing vulnerability DB as a tool error, never as a clean result', async () => {
    const h = harness({
      readDbInfo: async () => ({ present: false, updatedAt: null, downloadedAt: null, nextUpdate: null, version: null }),
    });
    expect(await errOf(h.runner.run(h.ctx))).toEqual({
      kind: 'tool',
      message: 'Vulnerability database not downloaded. Run scripts/trivy-update-db',
    });
    expect(h.runCalls).toHaveLength(0);
    expect(h.calls).toEqual([]);
  });

  it('returns completed when every detected ecosystem was assessed, with the contract summary', async () => {
    const h = harness();
    const r = await h.runner.run(h.ctx);
    expect(r.outcome).toBe('completed');
    expect(r.reasonCode).toBeUndefined();
    expect(r.summary).toMatchObject({
      scanner: 'trivy',
      scannerVersion: '0.58.1',
      findingsCount: 1,
      packageCount: 1,
      ecosystems: [{ name: 'npm', assessed: true }],
      dbUpdatedAt: '2026-11-29T00:00:00.000Z',
      dbAgeDays: 2,
      sbom: true,
      durationMs: 77,
    });
  });

  it('posts dependencies, then findings, then uploads the SBOM, then registers it', async () => {
    const h = harness();
    await h.runner.run(h.ctx);
    expect(h.calls).toEqual(['dependencies', 'findings', 'upload', 'artifact']);
    expect(h.uploads[0]).toEqual({ bucket: 'reports', key: 'tenants/org-1/audits/audit-1/sbom.cdx.json', sizeBytes: 10 });
    expect(h.artifacts[0]).toEqual({
      kind: 'sbom_cyclonedx',
      sizeBytes: 10,
      sha256: 'a'.repeat(64),
      objectKey: 'tenants/org-1/audits/audit-1/sbom.cdx.json',
    });
    expect(h.deps_[0]).toMatchObject({
      moduleId: '05',
      scanner: 'trivy',
      db: { updatedAt: '2026-11-29T00:00:00.000Z', downloadedAt: '2026-11-30T00:00:00.000Z', version: 2 },
    });
  });

  it('strips raw and evidence from module 05 findings', async () => {
    const h = harness();
    await h.runner.run(h.ctx);
    const f = h.findingBatches[0]!.findings[0]!;
    expect(h.findingBatches[0]!.moduleId).toBe('05');
    expect(f.raw).toBeUndefined();
    expect(f.evidence).toBeUndefined();
    expect(JSON.stringify(h.findingBatches)).not.toContain('must-not-be-posted');
  });

  it('a manifest without a lockfile makes the module not_assessed (no_lockfile) while the other ecosystem is still posted', async () => {
    const h = harness({ findManifests: async () => npmAndPy });
    const r = await h.runner.run(h.ctx);
    expect(r.outcome).toBe('not_assessed');
    expect(r.reasonCode).toBe('no_lockfile');
    expect(r.reason).toContain('pypi');
    expect(r.reason).not.toContain('npm,');
    expect(r.summary).toMatchObject({ ecosystems: [{ name: 'npm', assessed: true }, { name: 'pypi', assessed: false }] });

    const eco = h.deps_[0]!.ecosystems;
    expect(eco.find((e) => e.name === 'npm')).toMatchObject({ assessed: true, packageCount: 1 });
    expect(eco.find((e) => e.name === 'pypi')).toMatchObject({ assessed: false, reasonCode: 'no_lockfile', packageCount: 0 });
    // Data for the assessed ecosystem is still delivered.
    expect(h.calls).toEqual(['dependencies', 'findings', 'upload', 'artifact']);
    expect(h.findingBatches[0]!.findings).toHaveLength(1);
  });

  it('a lockfile that Trivy reported nothing for (e.g. unpinned requirements.txt) is not assessed', async () => {
    const h = harness({
      findManifests: async () => ({
        ecosystems: [{ name: 'pypi' as const, manifests: [], lockfiles: ['requirements.txt'] }],
        truncated: false,
      }),
      parseInventory: () => [],
      ecosystemsFromResults: () => [],
    });
    const r = await h.runner.run(h.ctx);
    expect(r).toMatchObject({ outcome: 'not_assessed', reasonCode: 'no_lockfile' });
    expect(h.deps_[0]!.ecosystems[0]).toMatchObject({ name: 'pypi', assessed: false });
  });

  it('records ecosystems Trivy found on its own as assessed', async () => {
    const h = harness({ ecosystemsFromResults: () => [{ name: 'npm', files: ['package-lock.json'] }, { name: 'gomod', files: ['go.sum'] }] });
    const r = await h.runner.run(h.ctx);
    expect(r.outcome).toBe('completed');
    expect(h.deps_[0]!.ecosystems.find((e) => e.name === 'gomod')).toMatchObject({ assessed: true, lockfiles: ['go.sum'] });
  });

  it('merges licenses from parseLicenses into packages that have none', async () => {
    const h = harness({
      parseInventory: () => [{ ...inv('npm', PKG_NPM, 'package-lock.json'), licenses: [] }],
      parseLicenses: () => [{ name: PKG_NPM, licenses: ['Apache-2.0'] }],
    });
    await h.runner.run(h.ctx);
    expect(h.deps_[0]!.packages[0]!.licenses).toEqual(['Apache-2.0']);
  });

  it('splits findings into batches of 2000 and still posts dependencies once', async () => {
    const h = harness({}, {}, 4001);
    await h.runner.run(h.ctx);
    expect(h.findingBatches.map((b) => b.findings.length)).toEqual([2000, 2000, 1]);
    expect(h.calls.filter((c) => c === 'dependencies')).toHaveLength(1);
  });

  it('posts dependencies and no findings request when there are zero findings', async () => {
    const h = harness({}, {}, 0);
    const r = await h.runner.run(h.ctx);
    expect(r.outcome).toBe('completed');
    expect(h.calls).toEqual(['dependencies', 'upload', 'artifact']);
  });

  it('replaces unsafe file paths instead of posting them', async () => {
    const h = harness({ parseInventory: () => [inv('npm', PKG_NPM, '../../etc/passwd')] });
    await h.runner.run(h.ctx);
    expect(h.deps_[0]!.packages[0]!.file).toBe('package-lock.json');
  });

  it('keeps a missing or invalid SBOM from failing the scan, and reports sbom:false with a code', async () => {
    const h = harness({
      validateSbom: async () => {
        throw new SbomError('invalid', 'SBOM is not a CycloneDX document');
      },
    });
    const r = await h.runner.run(h.ctx);
    expect(r.outcome).toBe('completed');
    expect(r.summary).toMatchObject({ sbom: false, sbomError: 'invalid' });
    expect(h.calls).toEqual(['dependencies', 'findings']);
  });

  it('maps an S3 upload failure to an infra error and never registers the artifact', async () => {
    const h = harness({
      uploadSbom: async () => {
        throw new Error('connect ECONNREFUSED');
      },
    });
    expect(await errOf(h.runner.run(h.ctx))).toMatchObject({ kind: 'infra' });
    expect(h.calls).not.toContain('artifact');
  });

  it('runs the container with the DB mounted read-only at /db-ro, a 512m tmpfs and a unique name', async () => {
    const h = harness();
    await h.runner.run(h.ctx);
    const o = h.runCalls[0]!;
    expect(o.image).toBe('audit-scanner-trivy:local');
    expect(o.targetDir).toBe('/scan');
    expect(o.name).toMatch(/^audit-scan-05-[0-9a-f-]+$/);
    expect(o.tmpfsSize).toBe('512m');
    expect(o.extraMounts).toEqual([{ host: resolve('./.cache/trivy-test'), container: '/db-ro' }]);
    expect(o.volumeMounts).toBeUndefined();
    expect(o.scratchTarget).toBe('/work');
    expect(o.signal).toBe(h.ctx.signal);
  });

  it('mounts the DB from the docker volume at /db-ro when TRIVY_DB_VOLUME is set (no host bind for the DB)', async () => {
    const h = harness({
      loadConfig: () => ({
        AUDIT_TMP_DIR: tmpRoot,
        SCANNER_IMAGE_GITLEAKS: 'g',
        DOCKER_BIN: 'docker',
        SCANNER_IMAGE_TRIVY: 'audit-scanner-trivy:local',
        TRIVY_CACHE_DIR: './.cache/trivy-test',
        TRIVY_DB_VOLUME: 'audit-trivy-db',
        S3_BUCKET_REPORTS: 'reports',
        SCANNER_IMAGE_SEMGREP: 's',
        RULES_DIR: './rules',
      }),
    });
    await h.runner.run(h.ctx);
    const o = h.runCalls[0]!;
    expect(o.volumeMounts).toEqual([{ volume: 'audit-trivy-db', container: '/db-ro' }]);
    expect(o.extraMounts).toBeUndefined();
    expect(o.scratchTarget).toBe('/work');
  });

  it('maps a missing image, container timeout, daemon trouble and non-zero exit', async () => {
    const noImage = harness({ imageExists: async () => false });
    expect(await errOf(noImage.runner.run(noImage.ctx))).toEqual({ kind: 'tool', message: 'Scanner image not built' });

    const timeout = harness({
      runContainer: async () => {
        throw new ContainerError('timeout', 'scanner timed out');
      },
    });
    expect((await errOf(timeout.runner.run(timeout.ctx)))?.kind).toBe('timeout');

    const down = harness({
      runContainer: async () => ({ exitCode: 125, durationMs: 1, stderrTail: 'Cannot connect to the Docker daemon at unix:///x' }),
    });
    expect((await errOf(down.runner.run(down.ctx)))?.kind).toBe('infra');

    const failed = harness({ runContainer: async () => ({ exitCode: 2, durationMs: 1, stderrTail: `leak ${PKG_NPM}` }) });
    const e = await errOf(failed.runner.run(failed.ctx));
    expect(e?.kind).toBe('tool');
    expect(e?.message).not.toContain(PKG_NPM);
  });

  it('treats a missing or unparseable report as a tool error, never as "no findings"', async () => {
    const missing = harness({ runContainer: async () => ({ exitCode: 0, durationMs: 1, stderrTail: '' }) });
    expect((await errOf(missing.runner.run(missing.ctx)))?.kind).toBe('tool');
    expect(missing.calls).toEqual([]);

    const garbage = harness({
      runContainer: async (o) => {
        await writeFile(join(o.outDir, 'trivy.json'), `{not json ${PKG_NPM}`);
        return { exitCode: 0, durationMs: 1, stderrTail: '' };
      },
    });
    const e = await errOf(garbage.runner.run(garbage.ctx));
    expect(e?.kind).toBe('tool');
    expect(e?.message).not.toContain(PKG_NPM);
  });

  it('maps API rejection (4xx) to a tool error and delivery failure to infra', async () => {
    const rejected = harness({}, {
      postDependencies: async () => {
        throw new ApiError(409, 'API rejected POST with status 409');
      },
    });
    expect((await errOf(rejected.runner.run(rejected.ctx)))?.kind).toBe('tool');

    const down = harness({}, {
      postFindings: async () => {
        throw new Error('API call failed after 5 attempts');
      },
    });
    expect((await errOf(down.runner.run(down.ctx)))?.kind).toBe('infra');
  });

  it('removes the job directory on success and on failure', async () => {
    const ok = harness();
    await ok.runner.run(ok.ctx);
    expect(await readdir(tmpRoot)).toEqual([]);

    const bad = harness({ runContainer: async () => ({ exitCode: 2, durationMs: 1, stderrTail: '' }) });
    await errOf(bad.runner.run(bad.ctx));
    expect(await readdir(tmpRoot)).toEqual([]);
  });

  it.skipIf(process.platform === 'win32')('creates the outDir 0o777 inside a 0o700 job directory', async () => {
    const { stat } = await import('node:fs/promises');
    const seen: { out?: number; job?: number } = {};
    const h = harness({
      runContainer: async (o) => {
        seen.out = (await stat(o.outDir)).mode & 0o777;
        seen.job = (await stat(join(o.outDir, '..'))).mode & 0o777;
        await writeFile(join(o.outDir, 'trivy.json'), '{}');
        return { exitCode: 0, durationMs: 1, stderrTail: '' };
      },
    });
    await h.runner.run(h.ctx);
    expect(seen).toEqual({ out: 0o777, job: 0o700 });
  });

  it('never logs package names, versions, advisory ids or file names', async () => {
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...a) => void lines.push(a.join(' ')));
    vi.spyOn(console, 'error').mockImplementation((...a) => void lines.push(a.join(' ')));
    const h = harness();
    await h.runner.run(h.ctx);
    expect(lines.length).toBeGreaterThan(0);
    const all = lines.join('\n');
    expect(all).not.toContain(PKG_NPM);
    expect(all).not.toContain('CVE-0000');
    expect(all).not.toContain('package-lock.json');
  });
});
