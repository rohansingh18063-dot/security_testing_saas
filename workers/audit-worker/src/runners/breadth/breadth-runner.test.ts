// WRITTEN, NOT RUN (Phase 3-7 build-only rule). TODO(verify on first run): pnpm --filter audit-worker test.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { semgrepAdapter } from '@audit/scanners';
import type { FindingsIngestRequest } from '@audit/shared';
import type { ApiClient } from '../../api-client.js';
import type { ModuleRunContext, ModuleRunner } from '../../runner.js';
import type { RunScannerOpts } from '../../sandbox/container.js';
import { mergeResults, normalizeBreadthFindings, withBreadth, type BreadthRunnerDeps } from './breadth-runner.js';
import type { BreadthScan } from './language-detect.js';

const FAKE_KEY = 'FAKE-NOT-A-REAL-KEY-0123456789abcdef';

const res = (checkId: string, path: string, over: Record<string, unknown> = {}) => ({
  check_id: `rules.breadth.java.${checkId}`,
  path: `/scan/${path}`,
  start: { line: 3 },
  end: { line: 3 },
  extra: { message: 'm', severity: 'WARNING', lines: `String k = "${FAKE_KEY}";`, metadata: { cwe: ['CWE-798'], confidence: 'MEDIUM', title: 'T' } },
  ...over,
});

const report = (results: unknown[]) => JSON.stringify({ version: '1.95.0', errors: [], results });
const scan = (counts: BreadthScan['counts']): BreadthScan => ({ counts, spring: false, goModule: false, pythonProject: false, truncated: false });

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'breadth-runner-test-'));
});
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

function harness(counts: BreadthScan['counts'], results: unknown[], baseOutcome: 'completed' | 'not_assessed' = 'not_assessed') {
  const posted: FindingsIngestRequest[] = [];
  const runs: RunScannerOpts[] = [];
  const api = { postFindings: async (_a: string, b: FindingsIngestRequest) => (posted.push(b), { inserted: b.findings.length }) } as unknown as ApiClient;
  const base: ModuleRunner = {
    moduleId: '02',
    run: async () =>
      baseOutcome === 'completed'
        ? { outcome: 'completed', summary: { findingsCount: 2, languagesAssessed: ['typescript'], unassessedLanguages: ['java'] } }
        : { outcome: 'not_assessed', reasonCode: 'language_not_supported', summary: { unassessedLanguages: ['java', 'go'] } },
  };
  const deps: Partial<BreadthRunnerDeps> = {
    loadConfig: () => ({ AUDIT_TMP_DIR: tmp, DOCKER_BIN: 'docker', SCANNER_IMAGE_SEMGREP: 'img', RULES_DIR: '/rules-root' }),
    imageExists: async () => true,
    getImageLabel: async () => '1.95.0',
    rulesDirExists: async () => true,
    adapter: semgrepAdapter,
    env: {},
    scanBreadth: async () => scan(counts),
    runContainer: async (o) => {
      runs.push(o);
      await writeFile(join(o.outDir, 'semgrep.json'), report(results));
      return { exitCode: 0, durationMs: 4, stderrTail: '' };
    },
  };
  const ctx: ModuleRunContext = {
    auditId: 'a1',
    orgId: 'o1',
    workspaceDir: async () => '/scan',
    signal: new AbortController().signal,
    report: () => undefined,
    api,
  };
  return { runner: withBreadth(base, '02', deps), ctx, posted, runs };
}

describe('withBreadth', () => {
  it('returns the base result untouched and runs nothing when there is no Java/Go source', async () => {
    const h = harness({ python: 4 }, []);
    const r = await h.runner.run(h.ctx);
    expect(r.outcome).toBe('not_assessed');
    expect(h.runs).toHaveLength(0);
    expect(h.posted).toHaveLength(0);
  });

  it('posts only this module bucket from the breadth folder, with no source line for credential rules', async () => {
    const h = harness({ java: 3 }, [
      res('audit-java-jwt-hardcoded-key', 'src/main/Auth.java'), // module 02, evidenceUnsafe
      res('audit-java-spring-csrf-disabled', 'src/main/Sec.java'), // module 02
      res('audit-java-print-stack-trace', 'src/main/X.java'), // module 11: not ours
      res('audit-java-empty-catch-block', 'src/main/Y.java'), // module 19: not ours
      res('js-code-injection-eval', 'src/a.js'), // module 01 rule: ignored
    ]);
    const r = await h.runner.run(h.ctx);
    expect(h.runs[0]!.extraMounts![0]!.host.replace(/\\/g, '/')).toMatch(/rules-root\/breadth$/);
    expect(h.posted).toHaveLength(1);
    expect(h.posted[0]!.moduleId).toBe('02');
    expect(h.posted[0]!.findings.map((f) => f.ruleId).sort()).toEqual(['audit-java-jwt-hardcoded-key', 'audit-java-spring-csrf-disabled']);
    expect(JSON.stringify(h.posted[0])).not.toContain(FAKE_KEY);
    expect(JSON.stringify(h.posted[0])).not.toContain('"raw"');
    expect(r.outcome).toBe('completed'); // Java-only project: really assessed by the breadth pack
    expect(r.summary).toMatchObject({ languagesAssessed: ['java'], breadth: { findingsCount: 2 } });
  });

  it('drops findings in test paths', () => {
    const adapted = semgrepAdapter.parse(JSON.parse(report([res('audit-java-spring-csrf-disabled', 'src/test/java/SecTest.java'), res('audit-go-insecure-cookie-flags', 'x_test.go')])), {
      targetRoot: '/scan',
    });
    expect(normalizeBreadthFindings(adapted, '02')).toHaveLength(0);
  });
});

describe('mergeResults', () => {
  it('adds counts and removes the now-assessed languages from unassessed', () => {
    const r = mergeResults(
      { outcome: 'completed', summary: { findingsCount: 2, languagesAssessed: ['typescript'], unassessedLanguages: ['java', 'rust'] } },
      { languages: ['java'], findingsCount: 1, ruleHits: {}, scannerVersion: 'v', scanErrorCount: 0 },
    );
    expect(r.summary).toMatchObject({ findingsCount: 3, languagesAssessed: ['java', 'typescript'], unassessedLanguages: ['rust'] });
  });
});
