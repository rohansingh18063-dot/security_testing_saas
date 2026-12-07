import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FindingsIngestRequest, NormalizedFinding, ScannerAdapter } from '@audit/shared';
import { ApiError, type ApiClient } from '../api-client.js';
import { ModuleError, type ModuleRunContext } from '../runner.js';
import { ContainerError, type RunScannerOpts } from '../sandbox/container.js';
import { createInfraRunner, INFRA_REPORT_FILE, type InfraRunnerDeps } from './infra.js';
import { NO_INFRA_FILES_REASON } from './infra/infra-files.js';

// Obviously fake values that must never reach the logs.
const FAKE_FILE = 'deploy/secret-looking-name.tf';
const FAKE_RULE = 'FAKE-RULE-DO-NOT-LOG';
const FAKE_SNIPPET = 'password = "FAKE-NOT-A-REAL-PASSWORD"';

const fakeFinding = (): NormalizedFinding => ({
  scanner: 'trivy',
  scannerVersion: '0.0.0',
  ruleId: FAKE_RULE,
  moduleId: '13',
  title: 'Fake misconfiguration',
  severity: 'high',
  confidence: 'likely',
  file: FAKE_FILE,
  line: 4,
  evidence: { snippet: FAKE_SNIPPET, masked: false },
  raw: { Code: FAKE_SNIPPET },
});

const fakeAdapter = (count = 1): ScannerAdapter =>
  ({ parse: () => Array.from({ length: count }, fakeFinding) }) as unknown as ScannerAdapter;

let tmpRoot: string;
beforeEach(async () => {
  tmpRoot = await mkdtemp(join(tmpdir(), 'infra-runner-test-'));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(tmpRoot, { recursive: true, force: true });
});

function harness(over: Partial<InfraRunnerDeps> = {}, apiOver: Partial<ApiClient> = {}) {
  const posted: { auditId: string; body: FindingsIngestRequest }[] = [];
  const order: string[] = [];
  const runCalls: RunScannerOpts[] = [];
  const api = {
    postFindings: async (auditId: string, body: FindingsIngestRequest) => {
      order.push('post');
      posted.push({ auditId, body });
      return { inserted: body.findings.length };
    },
    ...apiOver,
  } as unknown as ApiClient;

  const deps: Partial<InfraRunnerDeps> = {
    loadConfig: () => ({
      AUDIT_TMP_DIR: tmpRoot,
      SCANNER_IMAGE_GITLEAKS: 'audit-scanner-gitleaks:local',
      DOCKER_BIN: 'docker',
      SCANNER_IMAGE_TRIVY: 'audit-scanner-trivy:local',
      TRIVY_CACHE_DIR: './.cache/trivy',
      S3_BUCKET_REPORTS: 'reports',
      SCANNER_IMAGE_SEMGREP: 'audit-scanner-semgrep:local',
      RULES_DIR: './rules/semgrep',
    }),
    imageExists: async () => true,
    getImageLabel: async () => '0.58.1',
    findInfraFiles: async () => ({ counts: { terraform: 1 }, total: 1, kinds: ['terraform'], truncated: false }),
    getAdapter: () => fakeAdapter(),
    runContainer: async (o) => {
      runCalls.push(o);
      await writeFile(join(o.outDir, INFRA_REPORT_FILE), '{"Results":[]}');
      return { exitCode: 0, durationMs: 42, stderrTail: '' };
    },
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
  return { runner: createInfraRunner(deps), ctx, posted, runCalls, order };
}

const kindOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e instanceof ModuleError ? { kind: e.kind, message: e.message } : { kind: 'not-a-module-error', message: String(e) };
  }
  return null;
};

describe('infra runner', () => {
  it('is module 13', () => {
    expect(harness().runner.moduleId).toBe('13');
  });

  it('returns not_applicable without touching docker when there are no infrastructure files', async () => {
    const imageExists = vi.fn(async () => true);
    const h = harness({
      imageExists,
      findInfraFiles: async () => ({ counts: {}, total: 0, kinds: [], truncated: false }),
    });
    const result = await h.runner.run(h.ctx);
    expect(result.outcome).toBe('not_applicable');
    expect(result.reason).toBe(NO_INFRA_FILES_REASON);
    expect(imageExists).not.toHaveBeenCalled();
    expect(h.runCalls).toHaveLength(0);
    expect(h.posted).toHaveLength(0);
  });

  it('still scans when the file walk was truncated with zero hits (absence is not proven)', async () => {
    const h = harness({ findInfraFiles: async () => ({ counts: {}, total: 0, kinds: [], truncated: true }) });
    expect((await h.runner.run(h.ctx)).outcome).toBe('completed');
    expect(h.runCalls).toHaveLength(1);
  });

  it('posts findings with moduleId 13 before returning completed, in config mode, without raw or evidence', async () => {
    const h = harness();
    const result = await h.runner.run(h.ctx);
    expect(result.outcome).toBe('completed');
    expect(result.summary).toMatchObject({ scanner: 'trivy', mode: 'config', scannerVersion: '0.58.1', findingsCount: 1, durationMs: 42 });
    expect(h.posted).toHaveLength(1);
    const { auditId, body } = h.posted[0]!;
    expect(auditId).toBe('audit-1');
    expect(body.moduleId).toBe('13');
    expect(body.scanner).toBe('trivy');
    expect(body.scannerVersion).toBe('0.58.1');
    for (const f of body.findings) {
      expect(f.moduleId).toBe('13');
      expect(f.raw).toBeUndefined();
      expect(f.evidence).toBeUndefined();
    }
    expect(JSON.stringify(body)).not.toContain(FAKE_SNIPPET);

    const o = h.runCalls[0]!;
    expect(o.image).toBe('audit-scanner-trivy:local');
    expect(o.command).toEqual(['config']);
    expect(o.name).toMatch(/^audit-scan-13-[0-9a-f-]+$/);
    expect(o.signal).toBe(h.ctx.signal);
  });

  it('completes with zero findings and posts nothing when the report has none', async () => {
    const h = harness({ getAdapter: () => fakeAdapter(0) });
    const result = await h.runner.run(h.ctx);
    expect(result).toMatchObject({ outcome: 'completed', summary: { findingsCount: 0 } });
    expect(h.posted).toHaveLength(0);
  });

  it('reports Compose and Actions files as not assessed, without running the scanner when nothing else is present', async () => {
    const imageExists = vi.fn(async () => true);
    const h = harness({
      imageExists,
      findInfraFiles: async () => ({ counts: { compose: 2, ci: 1 }, total: 3, kinds: ['ci', 'compose'], truncated: false }),
    });
    const result = await h.runner.run(h.ctx);
    expect(result.outcome).toBe('not_assessed');
    expect(result.reasonCode).toBe('engine_unsupported_kinds');
    expect(result.reason).toContain('this engine does not evaluate Compose or Actions files');
    expect(result.summary).toMatchObject({ kinds: [], fileCounts: {}, notAssessedKinds: ['ci', 'compose'], notAssessedFileCounts: { ci: 1, compose: 2 } });
    expect(imageExists).not.toHaveBeenCalled();
    expect(h.runCalls).toHaveLength(0);
  });

  it('with mixed kinds scans and posts the assessed ones but is not_assessed, listing only assessed kinds as scanned', async () => {
    const h = harness({
      findInfraFiles: async () => ({ counts: { terraform: 1, compose: 1 }, total: 2, kinds: ['compose', 'terraform'], truncated: false }),
    });
    const result = await h.runner.run(h.ctx);
    expect(h.runCalls).toHaveLength(1);
    expect(h.posted).toHaveLength(1);
    expect(result.outcome).toBe('not_assessed');
    expect(result.summary).toMatchObject({
      findingsCount: 1,
      kinds: ['terraform'],
      fileCounts: { terraform: 1 },
      notAssessedKinds: ['compose'],
      limitations: ['this engine does not evaluate Compose or Actions files'],
    });
  });

  it('still scans a truncated walk that only saw Compose files (absence of other kinds is not proven)', async () => {
    const h = harness({ findInfraFiles: async () => ({ counts: { compose: 1 }, total: 1, kinds: ['compose'], truncated: true }) });
    const result = await h.runner.run(h.ctx);
    expect(h.runCalls).toHaveLength(1);
    expect(result.outcome).toBe('not_assessed');
  });

  it('keeps completed when only assessed kinds are present', async () => {
    const h = harness({
      findInfraFiles: async () => ({ counts: { dockerfile: 1, kubernetes: 2 }, total: 3, kinds: ['dockerfile', 'kubernetes'], truncated: false }),
    });
    const result = await h.runner.run(h.ctx);
    expect(result.outcome).toBe('completed');
    expect(result.summary).toMatchObject({ notAssessedKinds: [], limitations: [] });
  });

  it('splits more than 5000 findings into batches', async () => {
    const h = harness({ getAdapter: () => fakeAdapter(5001) });
    await h.runner.run(h.ctx);
    expect(h.posted.map((p) => p.body.findings.length)).toEqual([5000, 1]);
  });

  it('does not return completed when posting fails (nothing is claimed as assessed)', async () => {
    const h = harness({}, {
      postFindings: async () => {
        throw new ApiError(400, 'rejected');
      },
    });
    expect(await kindOf(h.runner.run(h.ctx))).toEqual({ kind: 'tool', message: 'Findings were rejected by the API (status 400)' });
    const down = harness({}, {
      postFindings: async () => {
        throw new Error('API call failed after 5 attempts');
      },
    });
    expect((await kindOf(down.runner.run(down.ctx)))?.kind).toBe('infra');
  });

  it('maps a missing image to a tool error and never starts a container', async () => {
    const h = harness({ imageExists: async () => false });
    expect(await kindOf(h.runner.run(h.ctx))).toEqual({ kind: 'tool', message: 'Scanner image not built' });
    expect(h.runCalls).toHaveLength(0);
  });

  it('maps an unreachable docker daemon (image check, run, exit 125) to infra', async () => {
    const a = harness({
      imageExists: async () => {
        throw new ContainerError('unreachable', 'down');
      },
    });
    expect((await kindOf(a.runner.run(a.ctx)))?.kind).toBe('infra');

    const b = harness({
      runContainer: async () => {
        throw new ContainerError('unreachable', 'spawn ENOENT');
      },
    });
    expect((await kindOf(b.runner.run(b.ctx)))?.kind).toBe('infra');

    const c = harness({
      runContainer: async () => ({ exitCode: 125, durationMs: 1, stderrTail: 'Cannot connect to the Docker daemon at unix:///x' }),
    });
    expect((await kindOf(c.runner.run(c.ctx)))?.kind).toBe('infra');
  });

  it('maps a container timeout to timeout, and other non-zero exits to tool without forwarding stderr', async () => {
    const t = harness({
      runContainer: async () => {
        throw new ContainerError('timeout', 'scanner timed out');
      },
    });
    expect((await kindOf(t.runner.run(t.ctx)))?.kind).toBe('timeout');

    const f = harness({ runContainer: async () => ({ exitCode: 2, durationMs: 1, stderrTail: `leaked ${FAKE_SNIPPET}` }) });
    const e = await kindOf(f.runner.run(f.ctx));
    expect(e?.kind).toBe('tool');
    expect(e?.message).not.toContain(FAKE_SNIPPET);
  });

  it('treats a missing or unparseable report as a tool error, never as "no findings"', async () => {
    const missing = harness({ runContainer: async () => ({ exitCode: 0, durationMs: 1, stderrTail: '' }) });
    expect((await kindOf(missing.runner.run(missing.ctx)))?.kind).toBe('tool');
    expect(missing.posted).toHaveLength(0);

    const garbage = harness({
      runContainer: async (o) => {
        await writeFile(join(o.outDir, INFRA_REPORT_FILE), `{not json ${FAKE_SNIPPET}`);
        return { exitCode: 0, durationMs: 1, stderrTail: '' };
      },
    });
    const e = await kindOf(garbage.runner.run(garbage.ctx));
    expect(e?.kind).toBe('tool');
    expect(e?.message).not.toContain(FAKE_SNIPPET);
  });

  it('fails with a tool error when the adapter is not installed', async () => {
    const h = harness({ getAdapter: () => undefined });
    expect((await kindOf(h.runner.run(h.ctx)))?.kind).toBe('tool');
    expect(h.runCalls).toHaveLength(0);
  });

  it('removes the job directory on success and on failure', async () => {
    await harness().runner.run(harness().ctx);
    const failing = harness({ runContainer: async () => ({ exitCode: 2, durationMs: 1, stderrTail: '' }) });
    await kindOf(failing.runner.run(failing.ctx));
    expect(await readdir(tmpRoot)).toEqual([]);
  });

  it('never logs finding fields (file names, rule ids, snippets)', async () => {
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...a) => void lines.push(a.join(' ')));
    vi.spyOn(console, 'error').mockImplementation((...a) => void lines.push(a.join(' ')));
    const h = harness();
    await h.runner.run(h.ctx);
    expect(lines.length).toBeGreaterThan(0);
    const all = lines.join('\n');
    expect(all).not.toContain(FAKE_FILE);
    expect(all).not.toContain(FAKE_RULE);
    expect(all).not.toContain(FAKE_SNIPPET);
  });
});
