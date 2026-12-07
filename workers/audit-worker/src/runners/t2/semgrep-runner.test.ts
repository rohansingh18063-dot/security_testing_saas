// WRITTEN, NOT RUN (Phase 3-7 build-only rule). TODO(verify on first run): pnpm --filter audit-worker test.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FindingsIngestRequest } from '@audit/shared';
import type { ApiClient } from '../../api-client.js';
import { ModuleError, type ModuleRunContext } from '../../runner.js';
import type { RunScannerOpts } from '../../sandbox/container.js';
import { semgrepAdapter } from '@audit/scanners';
import { createT2Runner, type T2RunnerDeps } from './semgrep-runner.js';
import { T2_SPECS } from './modules.js';
import type { T2AiAssist } from './types.js';
import type { T2LanguageCoverage } from './language-coverage.js';

// Obviously fake. FAKE_LINE stands in for a matched source line; it must never reach the API payload.
const FAKE_LINE = 'console.log("login", password, "FAKE-NOT-A-REAL-SECRET-0123456789")';

const result = (over: Record<string, unknown> = {}) => ({
  check_id: 'rules.errors.js-errors.t2-errors-secret-in-log',
  path: '/scan/src/auth.ts',
  start: { line: 7 },
  end: { line: 7 },
  extra: {
    message: 'A value whose name suggests a password is logged',
    severity: 'ERROR',
    lines: FAKE_LINE,
    metadata: { cwe: ['CWE-532: Insertion of Sensitive Information into Log File'], confidence: 'MEDIUM', title: 'A password, token or key may be written to the logs', hypothesis: false },
  },
  ...over,
});

const hypothesisResult = () =>
  result({
    check_id: 'rules.auth.js-auth-routes.t2-auth-route-no-middleware',
    path: '/scan/src/routes.ts',
    start: { line: 12 },
    end: { line: 14 },
    extra: {
      message: 'route has no auth',
      severity: 'ERROR', // a hostile or sloppy rule: must still be capped
      lines: 'app.post("/x", (req, res) => {})',
      metadata: { cwe: ['CWE-306'], confidence: 'HIGH', title: 'Possible: data-changing route has no login or permission check beside it', hypothesis: true },
    },
  });

const reportJson = (results: unknown[]) => JSON.stringify({ version: '1.95.0', errors: [], results });

const cov = (over: Partial<T2LanguageCoverage> = {}): T2LanguageCoverage => ({
  supported: { typescript: 3 },
  supportedTotal: 3,
  unsupported: {},
  unsupportedTotal: 0,
  truncated: false,
  ...over,
});

let tmpRoot: string;
beforeEach(async () => {
  tmpRoot = await mkdtemp(join(tmpdir(), 't2-runner-test-'));
});
afterEach(async () => {
  await rm(tmpRoot, { recursive: true, force: true });
});

function harness(over: Partial<T2RunnerDeps> = {}, reportResults: unknown[] = [result(), hypothesisResult()], moduleId: keyof typeof T2_SPECS = '11') {
  const posted: { auditId: string; body: FindingsIngestRequest }[] = [];
  const runCalls: RunScannerOpts[] = [];
  const api = {
    postFindings: async (auditId: string, body: FindingsIngestRequest) => {
      posted.push({ auditId, body });
      return { inserted: body.findings.length };
    },
  } as unknown as ApiClient;
  const deps: Partial<T2RunnerDeps> = {
    loadConfig: () => ({ AUDIT_TMP_DIR: tmpRoot, DOCKER_BIN: 'docker', SCANNER_IMAGE_SEMGREP: 'audit-scanner-semgrep:local', RULES_DIR: '/rules-root' }),
    imageExists: async () => true,
    getImageLabel: async () => '1.95.0',
    rulesDirExists: async () => true,
    scanCoverage: async () => cov(),
    adapter: semgrepAdapter,
    env: {},
    runContainer: async (o) => {
      runCalls.push(o);
      await writeFile(join(o.outDir, 'semgrep.json'), reportJson(reportResults));
      return { exitCode: 0, durationMs: 5, stderrTail: '' };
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
  return { runner: createT2Runner(T2_SPECS[moduleId], deps), ctx, posted, runCalls };
}

describe('T2 runner (module 11 spec)', () => {
  it('sets the module id, mounts ONLY its own rules folder, and posts before returning completed', async () => {
    const h = harness();
    const r = await h.runner.run(h.ctx);
    expect(r.outcome).toBe('completed');
    expect(h.runCalls).toHaveLength(1);
    // Windows-safe: only check the tail of the resolved path.
    expect(h.runCalls[0]!.extraMounts![0]!.container).toBe('/rules');
    expect(h.runCalls[0]!.extraMounts![0]!.host.replace(/\\/g, '/')).toMatch(/rules-root\/errors$/);
    expect(h.posted).toHaveLength(1);
    expect(h.posted[0]!.body.moduleId).toBe('11');
    for (const f of h.posted[0]!.body.findings) expect(f.moduleId).toBe('11');
  });

  it('never posts matched source lines or raw records; credential-rule evidence is dropped entirely', async () => {
    const h = harness();
    await h.runner.run(h.ctx);
    const body = JSON.stringify(h.posted[0]!.body);
    expect(body).not.toContain('FAKE-NOT-A-REAL-SECRET');
    expect(body).not.toContain('"raw"');
    const logFinding = h.posted[0]!.body.findings.find((f) => f.ruleId === 't2-errors-secret-in-log')!;
    expect(logFinding.evidence).toBeUndefined();
    expect(logFinding.title).toBe('A password, token or key may be written to the logs');
  });

  it('caps a hypothesis at low severity and potential confidence, whatever the rule said', async () => {
    const h = harness();
    await h.runner.run(h.ctx);
    const f = h.posted[0]!.body.findings.find((x) => x.ruleId === 't2-auth-route-no-middleware')!;
    expect(f.severity).toBe('low');
    expect(f.confidence).toBe('potential');
    expect(f.description).toContain('not a confirmed problem');
  });

  it('ignores findings that are not t2- rules (module 01 rules in the same report)', async () => {
    const other = result({ check_id: 'rules.js-ts.js-code-injection-eval' });
    const h = harness({}, [other]);
    const r = await h.runner.run(h.ctx);
    expect(h.posted).toHaveLength(0);
    expect(r.summary).toMatchObject({ findingsCount: 0 });
  });

  it('drops findings in test paths for module 11', async () => {
    const t = result({ path: '/scan/src/__tests__/auth.test.ts' });
    const h = harness({}, [t]);
    const r = await h.runner.run(h.ctx);
    expect(h.posted).toHaveLength(0);
    expect(r.summary).toMatchObject({ findingsCount: 0 });
  });

  it('only Go code: not_assessed language_not_supported, no container started', async () => {
    const h = harness({ scanCoverage: async () => cov({ supported: {}, supportedTotal: 0, unsupported: { go: 12 }, unsupportedTotal: 12 }) });
    const r = await h.runner.run(h.ctx);
    expect(r).toMatchObject({ outcome: 'not_assessed', reasonCode: 'language_not_supported' });
    expect(h.runCalls).toHaveLength(0);
  });

  it('no source files at all and a complete walk: not_applicable', async () => {
    const h = harness({ scanCoverage: async () => cov({ supported: {}, supportedTotal: 0 }) });
    const r = await h.runner.run(h.ctx);
    expect(r).toMatchObject({ outcome: 'not_applicable', reasonCode: 'no_source_files' });
  });

  it('truncated walk with nothing found still runs (absence is not proven)', async () => {
    const h = harness({ scanCoverage: async () => cov({ supported: {}, supportedTotal: 0, truncated: true }) });
    const r = await h.runner.run(h.ctx);
    expect(r.outcome).toBe('completed');
  });

  it('records languages the rules do not cover so a zero-finding result cannot read as clean', async () => {
    const h = harness({ scanCoverage: async () => cov({ unsupported: { go: 4 }, unsupportedTotal: 4 }) }, []);
    const r = await h.runner.run(h.ctx);
    expect(r.summary).toMatchObject({ findingsCount: 0, languagesAssessed: ['typescript'], unassessedLanguages: ['go'] });
  });

  it('missing image, rules or report are errors, never a clean result', async () => {
    const noImage = harness({ imageExists: async () => false });
    await expect(noImage.runner.run(noImage.ctx)).rejects.toBeInstanceOf(ModuleError);
    const noRules = harness({ rulesDirExists: async () => false });
    await expect(noRules.runner.run(noRules.ctx)).rejects.toMatchObject({ kind: 'tool' });
    const noReport = harness({ runContainer: async () => ({ exitCode: 0, durationMs: 1, stderrTail: '' }) });
    await expect(noReport.runner.run(noReport.ctx)).rejects.toMatchObject({ kind: 'tool', message: 'Scanner produced no report' });
  });

  it('a non-zero scanner exit is an error that does not forward stderr', async () => {
    const h = harness({ runContainer: async () => ({ exitCode: 2, durationMs: 1, stderrTail: FAKE_LINE }) });
    await expect(h.runner.run(h.ctx)).rejects.toMatchObject({ kind: 'tool', message: 'Scanner exited with code 2' });
  });
});

describe('T2 runner AI assist hook (default off)', () => {
  const hintFor = (ruleId: string, file: string, line: number) => ({
    ruleId,
    file,
    startLine: line,
    endLine: line,
    summary: 'Explains why logging this value is risky.',
    confidence: 'medium',
    severity: 'critical', // must be stripped
    status: 'fixed', // must be stripped
  });

  it('is not called when FEATURE_AI_ENABLED is not true, even with a helper injected', async () => {
    let called = 0;
    const ai: T2AiAssist = { suggest: async () => { called += 1; return []; } };
    const h = harness({ ai, env: {} });
    const r = await h.runner.run(h.ctx);
    expect(called).toBe(0);
    expect(r.summary).toMatchObject({ aiAssist: { label: 'AI-generated', status: 'disabled', hints: [] } });
  });

  it('with the flag on, hints are labelled, linked to a real finding and carry no severity or status', async () => {
    let seenInput: unknown;
    const ai: T2AiAssist = {
      suggest: async (inputs) => {
        seenInput = inputs;
        return [hintFor('t2-errors-secret-in-log', 'src/auth.ts', 7), hintFor('t2-errors-secret-in-log', 'src/other.ts', 7)];
      },
    };
    const h = harness({ ai, env: { FEATURE_AI_ENABLED: 'true' } });
    const r = await h.runner.run(h.ctx);
    const summary = r.summary as { aiAssist: { status: string; dropped: number; hints: Record<string, unknown>[] } };
    expect(summary.aiAssist.status).toBe('ok');
    expect(summary.aiAssist.dropped).toBe(1); // the hint for a file with no finding
    expect(summary.aiAssist.hints).toHaveLength(1);
    expect(summary.aiAssist.hints[0]).toMatchObject({ label: 'AI-generated', kind: 'explanation' });
    expect(Object.keys(summary.aiAssist.hints[0]!)).not.toContain('severity');
    expect(Object.keys(summary.aiAssist.hints[0]!)).not.toContain('status');
    // The helper saw metadata only: no snippet, message or source text.
    expect(JSON.stringify(seenInput)).not.toContain('FAKE-NOT-A-REAL-SECRET');
    expect(JSON.stringify(seenInput)).not.toContain('password');
    // Findings are unchanged by the hint (same severities as without AI).
    const f = h.posted[0]!.body.findings.find((x) => x.ruleId === 't2-errors-secret-in-log')!;
    expect(f.severity).toBe('high');
  });

  it('a throwing helper changes nothing and the module still completes', async () => {
    const ai: T2AiAssist = { suggest: async () => { throw new Error('provider said FAKE-NOT-A-REAL-SECRET'); } };
    const h = harness({ ai, env: { FEATURE_AI_ENABLED: 'true' } });
    const r = await h.runner.run(h.ctx);
    expect(r.outcome).toBe('completed');
    expect(JSON.stringify(r.summary)).not.toContain('FAKE-NOT-A-REAL-SECRET');
    expect(r.summary).toMatchObject({ aiAssist: { status: 'failed' } });
  });
});
