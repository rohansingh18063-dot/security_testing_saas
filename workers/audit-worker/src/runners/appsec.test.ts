import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FindingsIngestRequest } from '@audit/shared';
import { ApiError, type ApiClient } from '../api-client.js';
import { ModuleError, type ModuleRunContext } from '../runner.js';
import { ContainerError, type RunScannerOpts } from '../sandbox/container.js';
import { createAppSecRunner, type AppSecRunnerDeps } from './appsec.js';
import { languageOfFile, scanLanguages } from './appsec/language-scan.js';

// Obviously fake. FAKE_LINE stands in for the matched source line that semgrep puts in
// extra.lines; it must never reach the API payload or the logs.
const FAKE_LINE = 'const token = "FAKE-NOT-A-REAL-SECRET-0123456789"';
const FILE_NAME = 'src/private-handler.ts';
const RULE_ID = 'rules.js.hardcoded-token';

const reportJson = (count = 1, cwe = 'CWE-89: SQL Injection') =>
  JSON.stringify({
    version: '1.95.0',
    errors: [],
    results: Array.from({ length: count }, (_, i) => ({
      check_id: RULE_ID,
      path: `/scan/${FILE_NAME}`,
      start: { line: 3 + i, col: 1 },
      end: { line: 3 + i, col: 40 },
      extra: {
        message: 'Hardcoded credential',
        severity: 'ERROR',
        lines: FAKE_LINE,
        metadata: { cwe: [cwe], confidence: 'HIGH' },
      },
    })),
  });

let tmpRoot: string;
beforeEach(async () => {
  tmpRoot = await mkdtemp(join(tmpdir(), 'appsec-runner-test-'));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(tmpRoot, { recursive: true, force: true });
});

function harness(over: Partial<AppSecRunnerDeps> = {}, apiOver: Partial<ApiClient> = {}) {
  const posted: { auditId: string; body: FindingsIngestRequest }[] = [];
  const events: string[] = [];
  const runCalls: RunScannerOpts[] = [];
  const api = {
    postFindings: async (auditId: string, body: FindingsIngestRequest) => {
      events.push('post');
      posted.push({ auditId, body });
      return { inserted: body.findings.length };
    },
    ...apiOver,
  } as unknown as ApiClient;

  const deps: Partial<AppSecRunnerDeps> = {
    loadConfig: () => ({
      AUDIT_TMP_DIR: tmpRoot,
      DOCKER_BIN: 'docker',
      SCANNER_IMAGE_SEMGREP: 'audit-scanner-semgrep:local',
      RULES_DIR: './rules/semgrep',
    }),
    imageExists: async () => true,
    getImageLabel: async () => '1.95.0',
    rulesDirExists: async () => true,
    scanLanguages: async () => ({ counts: { typescript: 2 }, total: 2, languages: ['typescript'], truncated: false }),
    runContainer: async (o) => {
      runCalls.push(o);
      await writeFile(join(o.outDir, 'semgrep.json'), reportJson());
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
  return { runner: createAppSecRunner(deps), ctx, posted, events, runCalls };
}

const kindOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e instanceof ModuleError ? { kind: e.kind, message: e.message } : { kind: 'not-a-module-error', message: String(e) };
  }
  return null;
};

describe('appsec runner', () => {
  it('posts findings with moduleId 01 BEFORE returning completed, and builds the summary', async () => {
    const h = harness();
    const result = await h.runner.run(h.ctx);
    h.events.push('returned');

    expect(h.events).toEqual(['post', 'returned']);
    expect(result.outcome).toBe('completed');
    expect(result.summary).toMatchObject({
      scanner: 'semgrep',
      scannerVersion: '1.95.0',
      ruleCount: null,
      findingsCount: 1,
      languages: ['typescript'],
      durationMs: 42,
    });
    const { auditId, body } = h.posted[0]!;
    expect(auditId).toBe('audit-1');
    expect(body.moduleId).toBe('01');
    expect(body.scanner).toBe('semgrep');
    expect(body.findings[0]).toMatchObject({ moduleId: '01', ruleId: RULE_ID, file: FILE_NAME });
  });

  it('posts only module 01 findings: CWE-798 results are left to the secrets runner', async () => {
    const mixed = JSON.stringify({
      version: '1.95.0',
      errors: [],
      results: [
        ...(JSON.parse(reportJson(1)).results as object[]),
        ...(JSON.parse(reportJson(1, 'CWE-798: Use of Hard-coded Credentials')).results as { check_id: string }[]).map((r) => ({
          ...r,
          check_id: 'rules.js.hardcoded-secret',
        })),
      ],
    });
    const h = harness({
      runContainer: async (o) => {
        await writeFile(join(o.outDir, 'semgrep.json'), mixed);
        return { exitCode: 0, durationMs: 1, stderrTail: '' };
      },
    });
    const result = await h.runner.run(h.ctx);
    const all = h.posted.flatMap((p) => p.body.findings);
    expect(all.map((f) => f.ruleId)).toEqual([RULE_ID]);
    expect(all.every((f) => f.moduleId === '01')).toBe(true);
    expect(result.summary).toMatchObject({ findingsCount: 1 });
  });

  it('drops the raw semgrep result so matched source lines never reach the API', async () => {
    const h = harness();
    await h.runner.run(h.ctx);
    const body = h.posted[0]!.body;
    expect(body.findings[0]!.raw).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain(FAKE_LINE);
  });

  it('completes with zero findings and posts nothing when the report is empty', async () => {
    const h = harness({
      runContainer: async (o) => {
        await writeFile(join(o.outDir, 'semgrep.json'), JSON.stringify({ version: '1.95.0', results: [], errors: [] }));
        return { exitCode: 0, durationMs: 1, stderrTail: '' };
      },
    });
    const result = await h.runner.run(h.ctx);
    expect(result).toMatchObject({ outcome: 'completed', summary: { findingsCount: 0 } });
    expect(h.posted).toHaveLength(0);
  });

  it('mounts the rules read-only at /rules via extraMounts, with a unique name and the configured image', async () => {
    const h = harness();
    await h.runner.run(h.ctx);
    const o = h.runCalls[0]!;
    expect(o.image).toBe('audit-scanner-semgrep:local');
    expect(o.targetDir).toBe('/scan');
    expect(o.name).toMatch(/^audit-scan-01-[0-9a-f-]+$/);
    expect(o.extraMounts).toHaveLength(1);
    expect(o.extraMounts![0]!.container).toBe('/rules');
    expect(o.signal).toBe(h.ctx.signal);
  });

  it('returns not_applicable (and never touches docker) when there are no JS/TS/Python files', async () => {
    const imageExists = vi.fn(async () => true);
    const h = harness({
      imageExists,
      scanLanguages: async () => ({ counts: {}, total: 0, languages: [], truncated: false }),
    });
    const result = await h.runner.run(h.ctx);
    expect(result.outcome).toBe('not_applicable');
    expect(result.reasonCode).toBe('no_supported_source_files');
    expect(result.reason).toBeTruthy();
    expect(imageExists).not.toHaveBeenCalled();
    expect(h.runCalls).toHaveLength(0);
    expect(h.posted).toHaveLength(0);
  });

  it('does NOT claim not_applicable when the file walk was truncated with zero hits', async () => {
    const h = harness({
      scanLanguages: async () => ({ counts: {}, total: 0, languages: [], truncated: true }),
    });
    const result = await h.runner.run(h.ctx);
    expect(result.outcome).toBe('completed');
  });

  it('maps a missing image to a tool error and never starts a container', async () => {
    const h = harness({ imageExists: async () => false });
    expect(await kindOf(h.runner.run(h.ctx))).toEqual({ kind: 'tool', message: 'Scanner image not built' });
    expect(h.runCalls).toHaveLength(0);
  });

  it('maps a missing rules directory to a tool error with a clear reason', async () => {
    const h = harness({ rulesDirExists: async () => false });
    const e = await kindOf(h.runner.run(h.ctx));
    expect(e?.kind).toBe('tool');
    expect(e?.message).toContain('rules directory not found');
    expect(h.runCalls).toHaveLength(0);
  });

  it('maps an unreachable docker daemon (image check, run, exit 125) to infra', async () => {
    const a = harness({
      imageExists: async () => {
        throw new ContainerError('unreachable', 'docker daemon is not reachable');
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

  it('maps a container timeout to a timeout error', async () => {
    const h = harness({
      runContainer: async () => {
        throw new ContainerError('timeout', 'scanner timed out');
      },
    });
    expect((await kindOf(h.runner.run(h.ctx)))?.kind).toBe('timeout');
  });

  it('maps a non-zero exit to a tool error without forwarding stderr', async () => {
    const h = harness({ runContainer: async () => ({ exitCode: 2, durationMs: 1, stderrTail: `leaked ${FAKE_LINE}` }) });
    const e = await kindOf(h.runner.run(h.ctx));
    expect(e?.kind).toBe('tool');
    expect(e?.message).not.toContain('FAKE-NOT-A-REAL-SECRET');
  });

  it('treats a missing or unparseable report as a tool error, never as "no findings"', async () => {
    const missing = harness({ runContainer: async () => ({ exitCode: 0, durationMs: 1, stderrTail: '' }) });
    expect((await kindOf(missing.runner.run(missing.ctx)))?.kind).toBe('tool');
    expect(missing.posted).toHaveLength(0);

    const garbage = harness({
      runContainer: async (o) => {
        await writeFile(join(o.outDir, 'semgrep.json'), `{not json ${FAKE_LINE}`);
        return { exitCode: 0, durationMs: 1, stderrTail: '' };
      },
    });
    expect(await kindOf(garbage.runner.run(garbage.ctx))).toEqual({ kind: 'tool', message: 'Scanner report could not be parsed' });
  });

  it('maps API rejection (4xx) to a tool error and delivery failure to infra', async () => {
    const rejected = harness({}, {
      postFindings: async () => {
        throw new ApiError(400, 'API rejected POST with status 400');
      },
    });
    expect((await kindOf(rejected.runner.run(rejected.ctx)))?.kind).toBe('tool');

    const down = harness({}, {
      postFindings: async () => {
        throw new Error('API call failed after 5 attempts');
      },
    });
    expect((await kindOf(down.runner.run(down.ctx)))?.kind).toBe('infra');
  });

  it('removes the job directory on success and on failure', async () => {
    const ok = harness();
    await ok.runner.run(ok.ctx);
    expect(await readdir(tmpRoot)).toEqual([]);

    const bad = harness({ runContainer: async () => ({ exitCode: 2, durationMs: 1, stderrTail: '' }) });
    await kindOf(bad.runner.run(bad.ctx));
    expect(await readdir(tmpRoot)).toEqual([]);
  });

  it('never logs finding fields (file names, rule ids, matched lines)', async () => {
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...a) => void lines.push(a.join(' ')));
    vi.spyOn(console, 'error').mockImplementation((...a) => void lines.push(a.join(' ')));
    const h = harness();
    await h.runner.run(h.ctx);
    expect(lines.length).toBeGreaterThan(0);
    const all = lines.join('\n');
    expect(all).not.toContain('FAKE-NOT-A-REAL-SECRET');
    expect(all).not.toContain(FILE_NAME);
    expect(all).not.toContain(RULE_ID);
  });
});

describe('language scan', () => {
  it('classifies extensions and ignores declaration files and dotfiles', () => {
    expect(languageOfFile('a.ts')).toBe('typescript');
    expect(languageOfFile('a.tsx')).toBe('typescript');
    expect(languageOfFile('a.mjs')).toBe('javascript');
    expect(languageOfFile('a.PY')).toBe('python');
    expect(languageOfFile('types.d.ts')).toBeNull();
    expect(languageOfFile('.js')).toBeNull();
    expect(languageOfFile('README.md')).toBeNull();
  });

  it('counts files, skips node_modules and .git, and reports none for a docs-only tree', async () => {
    const { mkdir } = await import('node:fs/promises');
    await mkdir(join(tmpRoot, 'src'), { recursive: true });
    await mkdir(join(tmpRoot, 'node_modules', 'dep'), { recursive: true });
    await mkdir(join(tmpRoot, '.git'), { recursive: true });
    await writeFile(join(tmpRoot, 'src', 'a.ts'), '');
    await writeFile(join(tmpRoot, 'src', 'b.py'), '');
    await writeFile(join(tmpRoot, 'node_modules', 'dep', 'x.js'), '');
    await writeFile(join(tmpRoot, '.git', 'y.js'), '');
    const r = await scanLanguages(tmpRoot);
    expect(r).toMatchObject({ total: 2, languages: ['python', 'typescript'], truncated: false });

    const docs = await mkdtemp(join(tmpdir(), 'appsec-docs-'));
    try {
      await writeFile(join(docs, 'README.md'), '');
      expect((await scanLanguages(docs)).total).toBe(0);
    } finally {
      await rm(docs, { recursive: true, force: true });
    }
  });

  it('marks the result truncated when the entry limit is hit', async () => {
    for (let i = 0; i < 5; i++) await writeFile(join(tmpRoot, `f${i}.txt`), '');
    const r = await scanLanguages(tmpRoot, { maxEntries: 3, maxDepth: 5 });
    expect(r.truncated).toBe(true);
  });
});
