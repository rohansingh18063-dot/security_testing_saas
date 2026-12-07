import { mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ApiRoutesExtraction } from '@audit/scanners';
import type { ApiInventoryIngestRequest, FindingsIngestRequest, NormalizedFinding } from '@audit/shared';
import { ApiError, type ApiClient } from '../api-client.js';
import { ModuleError, type ModuleRunContext } from '../runner.js';
import { ContainerError, type RunScannerOpts } from '../sandbox/container.js';
import { constrainFindings, createApiDiscoveryRunner, sanitizeInventory, type ApiDiscoveryRunnerDeps } from './api-discovery.js';

const FAKE_SOURCE_LINE = 'app.get("/x", () => { const key = "FAKE-NOT-A-REAL-SECRET-0123456789"; })';

type Ep = ApiRoutesExtraction['endpoints'][number];
const ep = (over: Partial<Ep> = {}): Ep => ({
  method: 'get',
  path: '/users/:id',
  framework: 'express',
  file: 'src/app.js',
  line: 10,
  auth: 'none_detected',
  params: ['id'],
  dynamic: false,
  ...over,
});

const finding = (over: Partial<NormalizedFinding> = {}): NormalizedFinding => ({
  scanner: 'semgrep-api-routes',
  scannerVersion: '1.95.0',
  ruleId: 'api-route-no-auth-detected',
  moduleId: '03',
  title: 'State-changing endpoint without a detected auth check (heuristic)',
  description: 'Heuristic: no auth-looking middleware was found.',
  severity: 'low',
  confidence: 'potential',
  file: 'src/app.js',
  line: 10,
  raw: { lines: FAKE_SOURCE_LINE },
  ...over,
});

const extraction = (over: Partial<ApiRoutesExtraction> = {}): ApiRoutesExtraction => ({
  endpoints: [ep()],
  findings: [],
  frameworks: ['express'],
  dynamicCount: 0,
  unresolvedMounts: 0,
  truncated: false,
  scannerVersion: '1.95.0',
  ...over,
});

let tmpRoot: string;
beforeEach(async () => {
  tmpRoot = await mkdtemp(join(tmpdir(), 'api-discovery-test-'));
});
afterEach(async () => {
  await rm(tmpRoot, { recursive: true, force: true });
});

function harness(over: Partial<ApiDiscoveryRunnerDeps> = {}, apiOver: Record<string, unknown> = {}, ext: ApiRoutesExtraction = extraction()) {
  const events: string[] = [];
  const inventories: ApiInventoryIngestRequest[] = [];
  const findings: FindingsIngestRequest[] = [];
  const runCalls: RunScannerOpts[] = [];
  const api = {
    postApiInventory: async (_id: string, body: ApiInventoryIngestRequest) => {
      events.push('inventory');
      inventories.push(body);
    },
    postFindings: async (_id: string, body: FindingsIngestRequest) => {
      events.push('findings');
      findings.push(body);
      return { inserted: body.findings.length };
    },
    ...apiOver,
  } as unknown as ApiClient;

  const deps: Partial<ApiDiscoveryRunnerDeps> = {
    loadConfig: () => ({
      AUDIT_TMP_DIR: tmpRoot,
      DOCKER_BIN: 'docker',
      SCANNER_IMAGE_SEMGREP: 'audit-scanner-semgrep:local',
      API_ROUTES_RULES_DIR: './rules/semgrep/api-routes',
    }),
    imageExists: async () => true,
    getImageLabel: async () => '1.95.0',
    rulesDirExists: async () => true,
    scanLanguages: async () => ({ counts: { javascript: 2 }, total: 2, languages: ['javascript'], truncated: false }),
    runContainer: async (o) => {
      runCalls.push(o);
      await writeFile(join(o.outDir, 'semgrep.json'), JSON.stringify({ results: [], errors: [{}, {}] }));
      return { exitCode: 0, durationMs: 42, stderrTail: '' };
    },
    parseRoutes: () => ext,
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
  return { runner: createApiDiscoveryRunner(deps), ctx, events, inventories, findings, runCalls };
}

describe('apiDiscoveryRunner (module 03)', () => {
  it('is module 03', () => {
    expect(createApiDiscoveryRunner().moduleId).toBe('03');
  });

  it('is not_applicable when there are no JS/TS/Python files, before touching docker', async () => {
    const h = harness({
      scanLanguages: async () => ({ counts: {}, total: 0, languages: [], truncated: false }),
      imageExists: async () => {
        throw new Error('must not be called');
      },
    });
    expect(await h.runner.run(h.ctx)).toMatchObject({ outcome: 'not_applicable', reasonCode: 'no_supported_source_files' });
    expect(h.events).toEqual([]);
  });

  it('still scans when the language walk was truncated with zero hits', async () => {
    const h = harness({ scanLanguages: async () => ({ counts: {}, total: 0, languages: [], truncated: true }) });
    expect((await h.runner.run(h.ctx)).outcome).toBe('completed');
  });

  it('fails (never "empty API") when the image or the rules are missing', async () => {
    const noImage = harness({ imageExists: async () => false });
    await expect(noImage.runner.run(noImage.ctx)).rejects.toMatchObject({ kind: 'tool', message: 'Scanner image not built' });
    const noRules = harness({ rulesDirExists: async () => false });
    await expect(noRules.runner.run(noRules.ctx)).rejects.toMatchObject({ kind: 'tool' });
    expect(noRules.events).toEqual([]);
  });

  it('mounts only the API route rules, read-only path /rules, in the shared sandbox runner', async () => {
    const h = harness();
    await h.runner.run(h.ctx);
    const call = h.runCalls[0]!;
    expect(call.extraMounts).toHaveLength(1);
    expect(call.extraMounts![0]!.container).toBe('/rules');
    expect(call.extraMounts![0]!.host).toMatch(/api-routes$/);
    expect(call.targetDir).toBe('/scan');
    expect(call.name).toMatch(/^audit-scan-03-/);
  });

  it('posts the inventory BEFORE the findings and before returning completed', async () => {
    const h = harness({}, {}, extraction({ findings: [finding()] }));
    const r = await h.runner.run(h.ctx);
    expect(h.events).toEqual(['inventory', 'findings']);
    expect(r.outcome).toBe('completed');
    expect(r.summary).toMatchObject({ endpointCount: 1, frameworks: ['express'], findingsCount: 1, scanErrorCount: 2, scannerVersion: '1.95.0' });
    expect(h.inventories[0]).toMatchObject({ moduleId: '03', scanner: 'semgrep-api-routes', scannerVersion: '1.95.0', truncated: false });
    expect(h.inventories[0]!.endpoints[0]).toEqual({ method: 'GET', path: '/users/:id', framework: 'express', file: 'src/app.js', line: 10, auth: 'none_detected', params: ['id'] });
    // Only the ingest schema's keys are sent (it is strict): no `dynamic`, no `frameworks`.
    expect(Object.keys(h.inventories[0]!).sort()).toEqual(['endpoints', 'moduleId', 'scanner', 'scannerVersion', 'truncated']);
  });

  it('posts an empty inventory when no routes were recognised (the API shows that as not assessed)', async () => {
    const h = harness({}, {}, extraction({ endpoints: [], frameworks: [] }));
    const r = await h.runner.run(h.ctx);
    expect(r).toMatchObject({ outcome: 'completed', summary: { endpointCount: 0, frameworks: [] } });
    expect(h.events).toEqual(['inventory']);
  });

  it('never posts raw semgrep output (matched source lines may be secrets)', async () => {
    const h = harness({}, {}, extraction({ findings: [finding()] }));
    await h.runner.run(h.ctx);
    expect(JSON.stringify([h.inventories, h.findings])).not.toContain('FAKE-NOT-A-REAL-SECRET');
    expect(h.findings[0]!.findings[0]!.raw).toBeUndefined();
  });

  it('maps API rejection to tool and delivery failure to infra; container errors like the other runners', async () => {
    const rejected = harness({}, { postApiInventory: async () => { throw new ApiError(409, 'x'); } });
    await expect(rejected.runner.run(rejected.ctx)).rejects.toMatchObject({ kind: 'tool' });
    const down = harness({}, { postApiInventory: async () => { throw new Error('net'); } });
    const err = await down.runner.run(down.ctx).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ModuleError);
    expect((err as ModuleError).kind).toBe('infra');

    const timeout = harness({ runContainer: async () => { throw new ContainerError('timeout', 't'); } });
    await expect(timeout.runner.run(timeout.ctx)).rejects.toMatchObject({ kind: 'timeout' });
    const unreachable = harness({ runContainer: async () => { throw new ContainerError('unreachable', 'u'); } });
    await expect(unreachable.runner.run(unreachable.ctx)).rejects.toMatchObject({ kind: 'infra' });
    const exit = harness({ runContainer: async () => ({ exitCode: 2, durationMs: 1, stderrTail: 'secret-looking text' }) });
    const exitErr = await exit.runner.run(exit.ctx).catch((e: unknown) => e as ModuleError);
    expect((exitErr as ModuleError).kind).toBe('tool');
    expect((exitErr as ModuleError).message).not.toContain('secret-looking');
  });

  it('a missing report or an unparseable one is an error, never "no routes"', async () => {
    const missing = harness({ runContainer: async () => ({ exitCode: 0, durationMs: 1, stderrTail: '' }) });
    await expect(missing.runner.run(missing.ctx)).rejects.toMatchObject({ kind: 'tool', message: 'Scanner produced no report' });
    const bad = harness({ parseRoutes: () => { throw new Error('quotes FAKE-NOT-A-REAL-SECRET'); } });
    const err = (await bad.runner.run(bad.ctx).catch((e: unknown) => e)) as ModuleError;
    expect(err.message).toBe('Scanner report could not be parsed');
  });

  it('removes its job directory afterwards', async () => {
    const h = harness();
    await h.runner.run(h.ctx);
    expect((await readdir(tmpRoot)).filter((n) => n.startsWith('scan03-'))).toEqual([]);
    await expect(stat(join(tmpRoot, 'out'))).rejects.toBeTruthy();
  });
});

describe('sanitizeInventory', () => {
  it('normalises, de-duplicates on the database key and drops records the ingest schema would reject', () => {
    const out = sanitizeInventory(
      [
        ep(),
        ep(), // duplicate
        ep({ method: 'GET1' }), // not letters only
        ep({ file: '../etc/passwd' }),
        ep({ file: '/abs/path.js' }),
        ep({ line: 0 }),
        ep({ path: '' }),
        ep({ path: '/a\nb', line: 11 }), // control characters are stripped, not rejected
        ep({ framework: 'Fast-API!', line: 12, auth: 'bogus' as never, params: ['a', 'a', '', 'x'.repeat(300)] }),
      ],
      false,
    );
    expect(out.endpoints.map((e) => `${e.method} ${e.path} ${e.line}`)).toEqual(['GET /users/:id 10', 'GET /a b 11', 'GET /users/:id 12']);
    expect(out.dropped).toBe(5);
    expect(out.endpoints[2]).toMatchObject({ framework: 'fast-api', auth: 'unknown' });
    expect(out.endpoints[2]!.params).toEqual(['a', 'x'.repeat(100)]);
    expect(out.frameworks).toEqual(['express', 'fast-api']);
  });

  it('caps at 5000 endpoints and 50 params and reports truncation', () => {
    const many = Array.from({ length: 5003 }, (_, i) => ep({ line: i + 1, params: Array.from({ length: 80 }, (_, k) => `p${k}`) }));
    const out = sanitizeInventory(many, false);
    expect(out.endpoints).toHaveLength(5000);
    expect(out.endpoints[0]!.params).toHaveLength(50);
    expect(out.truncated).toBe(true);
    expect(sanitizeInventory([ep()], true).truncated).toBe(true);
  });
});

describe('constrainFindings', () => {
  it('caps severity at low, never confirmed, always heuristic wording, no raw/evidence', () => {
    const [f] = constrainFindings(
      [finding({ severity: 'high', confidence: 'confirmed', title: 'Missing auth', description: 'No auth.', evidence: { snippet: FAKE_SOURCE_LINE, masked: false } })],
      '9.9.9',
    );
    expect(f).toMatchObject({ severity: 'low', confidence: 'likely', moduleId: '03', scannerVersion: '9.9.9' });
    expect(f!.description).toMatch(/heuristic/i);
    expect(f!.raw).toBeUndefined();
    expect(f!.evidence).toBeUndefined();
  });

  it('leaves an already heuristic, low or info finding unchanged', () => {
    const base = finding({ severity: 'info' });
    const [f] = constrainFindings([base], '1.95.0');
    expect(f).toMatchObject({ severity: 'info', confidence: 'potential', description: base.description });
  });
});
