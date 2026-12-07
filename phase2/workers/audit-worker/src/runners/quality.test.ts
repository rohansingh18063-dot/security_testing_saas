import { describe, expect, it } from 'vitest';
import type { FindingsIngestRequest, NormalizedFinding, QualityIngestRequest, ScannerAdapter } from '@audit/shared';
import { ApiError, type ApiClient } from '../api-client.js';
import type { Phase2ApiMethods } from '../api-client.phase2.js';
import { ModuleError, type ModuleRunContext } from '../runner.js';
import { clampQualityFinding, createQualityRunner, type QualityRunnerDeps } from './quality.js';
import type { QualityReports } from './quality/shared-run.js';
import type { QualityParts } from './quality/types.js';

const finding = (over: Partial<NormalizedFinding> = {}): NormalizedFinding => ({
  scanner: 'quality',
  scannerVersion: 'x',
  ruleId: 'quality-circular-dependency',
  moduleId: '09',
  title: 'Circular dependency between source files',
  severity: 'low',
  confidence: 'likely',
  file: 'src/a.ts',
  line: 1,
  raw: { secretish: 'FAKE-RAW-VALUE-DO-NOT-POST' },
  ...over,
});

const goodParts: QualityParts = {
  truncated: false,
  metrics: {
    filesAnalysed: 12,
    largeFiles: [{ file: 'src/big.ts', lines: 1500 }],
    complexFunctions: [{ file: 'src/a.ts', name: 'doIt', complexity: 40 }],
    circularDependencies: [['src/a.ts', 'src/b.ts']],
    orphanModules: ['src/unused.ts'],
  },
};

function harness(over: Partial<QualityRunnerDeps> = {}, apiOver: Partial<ApiClient & Phase2ApiMethods> = {}) {
  const events: string[] = [];
  const findingsPosted: FindingsIngestRequest[] = [];
  const qualityPosted: QualityIngestRequest[] = [];
  const api = {
    postFindings: async (_a: string, body: FindingsIngestRequest) => {
      events.push('findings');
      findingsPosted.push(body);
      return { inserted: body.findings.length };
    },
    postQuality: async (_a: string, body: QualityIngestRequest) => {
      events.push('quality');
      qualityPosted.push(body);
    },
    ...apiOver,
  } as unknown as ApiClient;
  const adapter: ScannerAdapter = { name: 'quality', moduleId: '09', parse: () => [finding()] };
  const reports: QualityReports = { quality: '{"fake":true}', architecture: '{}', scannerVersion: '1.0.0', durationMs: 5, fromCache: false };
  const deps: Partial<QualityRunnerDeps> = {
    scanLanguages: async () => ({ counts: { typescript: 3 }, total: 3, languages: ['typescript'], truncated: false }),
    obtain: async () => reports,
    adapter,
    parseMetrics: () => goodParts,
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
  return { runner: createQualityRunner(deps), ctx, events, findingsPosted, qualityPosted };
}

const kindOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e instanceof ModuleError ? { kind: e.kind, message: e.message } : { kind: 'not-a-module-error', message: String(e) };
  }
  return null;
};

describe('quality runner (09)', () => {
  it('posts findings and metrics BEFORE returning completed', async () => {
    const h = harness();
    const result = await h.runner.run(h.ctx);
    h.events.push('returned');
    expect(h.events).toEqual(['findings', 'quality', 'returned']);
    expect(result.outcome).toBe('completed');
    expect(result.summary).toMatchObject({
      findingsCount: 1,
      filesAnalysed: 12,
      largeFilesCount: 1,
      complexFunctionsCount: 1,
      circularDependenciesCount: 1,
      orphanModulesCount: 1,
      truncated: false,
      scannerVersion: '1.0.0',
    });
    expect(h.findingsPosted[0]).toMatchObject({ moduleId: '09', scanner: 'quality', scannerVersion: '1.0.0' });
    expect(h.qualityPosted[0]).toMatchObject({ moduleId: '09', scannerVersion: '1.0.0', truncated: false });
    expect(h.qualityPosted[0]!.metrics.filesAnalysed).toBe(12);
  });

  it('drops the raw scanner record from posted findings', async () => {
    const h = harness();
    await h.runner.run(h.ctx);
    expect(JSON.stringify(h.findingsPosted)).not.toContain('FAKE-RAW-VALUE');
  });

  it('still posts the metrics (completed) when there are zero findings', async () => {
    const h = harness({ adapter: { name: 'quality', moduleId: '09', parse: () => [] } });
    const result = await h.runner.run(h.ctx);
    expect(result.outcome).toBe('completed');
    expect(h.findingsPosted).toHaveLength(0);
    expect(h.qualityPosted).toHaveLength(1);
  });

  it('is not_applicable without source files and never starts the scanner', async () => {
    let obtained = false;
    const h = harness({
      scanLanguages: async () => ({ counts: {}, total: 0, languages: [], truncated: false }),
      obtain: async () => {
        obtained = true;
        throw new Error('must not run');
      },
    });
    const result = await h.runner.run(h.ctx);
    expect(result).toMatchObject({ outcome: 'not_applicable', reasonCode: 'no_supported_source_files' });
    expect(obtained).toBe(false);
    expect(h.events).toEqual([]);
  });

  it('is not_assessed for a Python-only project', async () => {
    const h = harness({
      scanLanguages: async () => ({ counts: { python: 2 }, total: 2, languages: ['python'], truncated: false }),
    });
    expect(await h.runner.run(h.ctx)).toMatchObject({ outcome: 'not_assessed', reasonCode: 'language_not_supported' });
    expect(h.events).toEqual([]);
  });

  it('errors (never "no findings") when the report is missing', async () => {
    const h = harness({
      obtain: async () => ({ quality: null, architecture: '{}', scannerVersion: null, durationMs: 1, fromCache: false }),
    });
    expect(await kindOf(h.runner.run(h.ctx))).toEqual({ kind: 'tool', message: 'Scanner produced no report' });
    expect(h.events).toEqual([]);
  });

  it('maps a parse failure to a fixed message that does not echo the parser error', async () => {
    const h = harness({
      parseMetrics: () => {
        throw new Error('unexpected token FAKE-LEAK-IN-PARSER-ERROR');
      },
    });
    const e = await kindOf(h.runner.run(h.ctx));
    expect(e).toEqual({ kind: 'tool', message: 'Scanner report could not be parsed' });
    expect(JSON.stringify(e)).not.toContain('FAKE-LEAK');
  });

  it('propagates container errors from the shared run unchanged', async () => {
    const h = harness({
      obtain: async () => {
        throw new ModuleError('infra', 'Docker is not reachable');
      },
    });
    expect(await kindOf(h.runner.run(h.ctx))).toEqual({ kind: 'infra', message: 'Docker is not reachable' });
  });

  it('maps API 4xx to tool and other failures to infra', async () => {
    const rejected = harness({}, { postQuality: async () => { throw new ApiError(400, 'bad'); } });
    expect(await kindOf(rejected.runner.run(rejected.ctx))).toMatchObject({ kind: 'tool', message: expect.stringContaining('400') });
    const down = harness({}, { postFindings: async () => { throw new Error('network'); } });
    expect(await kindOf(down.runner.run(down.ctx))).toEqual({ kind: 'infra', message: 'Could not deliver results to the API' });
  });

  it('batches findings at 5000', async () => {
    const many = Array.from({ length: 5001 }, (_, i) => finding({ line: i + 1 }));
    const h = harness({ adapter: { name: 'quality', moduleId: '09', parse: () => many } });
    await h.runner.run(h.ctx);
    expect(h.findingsPosted.map((b) => b.findings.length)).toEqual([5000, 1]);
  });

  it('sanitises metrics before posting (invalid paths dropped)', async () => {
    const h = harness({
      parseMetrics: () => ({
        truncated: false,
        metrics: { ...goodParts.metrics, largeFiles: [{ file: '../../etc/passwd', lines: 9 }, { file: 'ok.ts', lines: 3 }] },
      }),
    });
    await h.runner.run(h.ctx);
    expect(h.qualityPosted[0]!.metrics.largeFiles).toEqual([{ file: 'ok.ts', lines: 3 }]);
  });

  it('does not post when the audit was cancelled', async () => {
    const h = harness();
    const ac = new AbortController();
    ac.abort();
    const ctx = { ...h.ctx, signal: ac.signal };
    expect(await kindOf(h.runner.run(ctx))).toEqual({ kind: 'tool', message: 'Scan cancelled' });
    expect(h.events).toEqual([]);
  });
});

describe('clampQualityFinding', () => {
  it('caps severity at low, never confirmed, forces module 09 and the run version', () => {
    const out = clampQualityFinding(finding({ severity: 'critical', confidence: 'confirmed', moduleId: '01' }), '9.9.9');
    expect(out).toMatchObject({ severity: 'low', confidence: 'likely', moduleId: '09', scannerVersion: '9.9.9' });
    expect(out.raw).toBeUndefined();
  });
  it('keeps info and potential as they are', () => {
    expect(clampQualityFinding(finding({ severity: 'info', confidence: 'potential' }), 'v')).toMatchObject({
      severity: 'info',
      confidence: 'potential',
    });
  });
});
