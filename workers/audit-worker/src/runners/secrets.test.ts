import { mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gitleaksAdapter } from '@audit/scanners';
import { isMaskedSnippet, type FindingsIngestRequest } from '@audit/shared';
import { ApiError, type ApiClient } from '../api-client.js';
import { ModuleError, type ModuleRunContext } from '../runner.js';
import { ContainerError, type RunScannerOpts } from '../sandbox/container.js';
import { createSecretsRunner, type SecretsRunnerDeps } from './secrets.js';

// Obviously fake values. FAKE_VALUE stands in for what gitleaks would have put in "Secret"/"Match"
// if redaction were off; none of it may reach the API or the logs.
const FAKE_VALUE = 'FAKE-NOT-A-REAL-SECRET-0123456789abcdef';
const FILE_NAME = 'config/private-settings.env';

const reportJson = (count = 1) =>
  JSON.stringify(
    Array.from({ length: count }, (_, i) => ({
      RuleID: 'aws-access-token',
      Description: 'AWS Access Key',
      File: `/scan/${FILE_NAME}`,
      StartLine: 3 + i,
      EndLine: 3 + i,
      Secret: FAKE_VALUE,
      Match: `key = ${FAKE_VALUE}`,
      Line: `key = ${FAKE_VALUE}`,
      Fingerprint: `/scan/${FILE_NAME}:aws-access-token:${3 + i}`,
    })),
  );

let tmpRoot: string;
beforeEach(async () => {
  tmpRoot = await mkdtemp(join(tmpdir(), 'secrets-runner-test-'));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(tmpRoot, { recursive: true, force: true });
});

function harness(over: Partial<SecretsRunnerDeps> = {}, apiOver: Partial<ApiClient> = {}) {
  const posted: { auditId: string; body: FindingsIngestRequest }[] = [];
  const runCalls: RunScannerOpts[] = [];
  const observed: { outMode?: number; jobMode?: number } = {};
  const api = {
    postFindings: async (auditId: string, body: FindingsIngestRequest) => {
      posted.push({ auditId, body });
      return { inserted: body.findings.length };
    },
    ...apiOver,
  } as unknown as ApiClient;

  const deps: Partial<SecretsRunnerDeps> = {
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
    getImageLabel: async () => '8.21.2',
    runContainer: async (o) => {
      runCalls.push(o);
      const out = await stat(o.outDir);
      observed.outMode = out.mode & 0o777;
      observed.jobMode = (await stat(join(o.outDir, '..'))).mode & 0o777;
      await writeFile(join(o.outDir, 'gitleaks.json'), reportJson());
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
  return { runner: createSecretsRunner(deps), ctx, posted, runCalls, observed };
}

const kindOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e instanceof ModuleError ? { kind: e.kind, message: e.message } : { kind: 'not-a-module-error', message: String(e) };
  }
  return null;
};

describe('secrets runner', () => {
  it('posts masked findings and returns completed with findingsCount', async () => {
    const h = harness();
    const result = await h.runner.run(h.ctx);

    expect(result.outcome).toBe('completed');
    expect(result.summary).toMatchObject({
      scanner: 'gitleaks',
      scannerVersion: '8.21.2',
      findingsCount: 1,
      durationMs: 42,
      gitHistoryAssessed: false,
      gitHistoryStatus: 'no_history',
    });
    expect(h.posted).toHaveLength(1);
    const { auditId, body } = h.posted[0]!;
    expect(auditId).toBe('audit-1');
    expect(body.moduleId).toBe('06');
    expect(body.scanner).toBe('gitleaks');
    expect(body.scannerVersion).toBe('8.21.2');
    for (const f of body.findings) {
      expect(f.evidence?.masked).toBe(true);
      expect(isMaskedSnippet(f.evidence?.snippet)).toBe(true);
      expect(f.raw).toBeUndefined();
    }
    // The fake secret value never reaches the API payload, even though it was in the report.
    expect(JSON.stringify(body)).not.toContain(FAKE_VALUE);
  });

  it('completes with zero findings and posts nothing when the report is empty', async () => {
    const h = harness({
      runContainer: async (o) => {
        await writeFile(join(o.outDir, 'gitleaks.json'), '[]');
        return { exitCode: 0, durationMs: 1, stderrTail: '' };
      },
    });
    const result = await h.runner.run(h.ctx);
    expect(result).toMatchObject({ outcome: 'completed', summary: { findingsCount: 0, gitHistoryAssessed: false, gitHistoryStatus: 'no_history' } });
    expect(h.posted).toHaveLength(0);
  });

  it('splits more than 5000 findings into batches', async () => {
    const h = harness({
      runContainer: async (o) => {
        await writeFile(join(o.outDir, 'gitleaks.json'), reportJson(5001));
        return { exitCode: 0, durationMs: 1, stderrTail: '' };
      },
    });
    const result = await h.runner.run(h.ctx);
    expect(result.summary).toMatchObject({ findingsCount: 5001 });
    expect(h.posted.map((p) => p.body.findings.length)).toEqual([5000, 1]);
  });

  it('runs the container against the workspace with a unique name and the configured image', async () => {
    const h = harness();
    await h.runner.run(h.ctx);
    const o = h.runCalls[0]!;
    expect(o.image).toBe('audit-scanner-gitleaks:local');
    expect(o.targetDir).toBe('/scan');
    expect(o.name).toMatch(/^audit-scan-06-[0-9a-f-]+$/);
    expect(o.signal).toBe(h.ctx.signal);
  });

  it.skipIf(process.platform === 'win32')('creates the outDir 0o777 inside a 0o700 job directory, and removes it afterwards', async () => {
    const h = harness();
    await h.runner.run(h.ctx);
    expect(h.observed.outMode).toBe(0o777);
    expect(h.observed.jobMode).toBe(0o700);
    expect(await readdir(tmpRoot)).toEqual([]);
  });

  it('removes the job directory even when the scan fails', async () => {
    const h = harness({ runContainer: async () => ({ exitCode: 2, durationMs: 1, stderrTail: '' }) });
    await kindOf(h.runner.run(h.ctx));
    expect(await readdir(tmpRoot)).toEqual([]);
  });

  it('maps a missing image to a tool error "Scanner image not built" and never starts a container', async () => {
    const h = harness({ imageExists: async () => false });
    expect(await kindOf(h.runner.run(h.ctx))).toEqual({ kind: 'tool', message: 'Scanner image not built' });
    expect(h.runCalls).toHaveLength(0);
  });

  it('maps an unreachable docker daemon (image check) to an infra error', async () => {
    const h = harness({
      imageExists: async () => {
        throw new ContainerError('unreachable', 'docker daemon is not reachable');
      },
    });
    expect((await kindOf(h.runner.run(h.ctx)))?.kind).toBe('infra');
  });

  it('maps an unreachable docker daemon (run) to an infra error', async () => {
    const h = harness({
      runContainer: async () => {
        throw new ContainerError('unreachable', 'spawn ENOENT');
      },
    });
    expect((await kindOf(h.runner.run(h.ctx)))?.kind).toBe('infra');
  });

  it('maps docker exit 125 with a daemon message to infra, other non-zero exits to tool', async () => {
    const down = harness({
      runContainer: async () => ({ exitCode: 125, durationMs: 1, stderrTail: 'Cannot connect to the Docker daemon at unix:///x' }),
    });
    expect((await kindOf(down.runner.run(down.ctx)))?.kind).toBe('infra');

    const failed = harness({ runContainer: async () => ({ exitCode: 2, durationMs: 1, stderrTail: `leaked ${FAKE_VALUE}` }) });
    const e = await kindOf(failed.runner.run(failed.ctx));
    expect(e?.kind).toBe('tool');
    expect(e?.message).not.toContain(FAKE_VALUE); // stderr is never forwarded
  });

  it('maps a container timeout to a timeout error', async () => {
    const h = harness({
      runContainer: async () => {
        throw new ContainerError('timeout', 'scanner timed out');
      },
    });
    expect((await kindOf(h.runner.run(h.ctx)))?.kind).toBe('timeout');
  });

  it('treats a missing or unparseable report as a tool error, never as "no findings"', async () => {
    const missing = harness({ runContainer: async () => ({ exitCode: 0, durationMs: 1, stderrTail: '' }) });
    expect((await kindOf(missing.runner.run(missing.ctx)))?.kind).toBe('tool');
    expect(missing.posted).toHaveLength(0);

    const garbage = harness({
      runContainer: async (o) => {
        await writeFile(join(o.outDir, 'gitleaks.json'), `{not json ${FAKE_VALUE}`);
        return { exitCode: 0, durationMs: 1, stderrTail: '' };
      },
      adapter: gitleaksAdapter,
    });
    const e = await kindOf(garbage.runner.run(garbage.ctx));
    expect(e).toEqual({ kind: 'tool', message: 'Scanner report could not be parsed' });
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

  it('never logs finding fields (file names, values, rule ids)', async () => {
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...a) => void lines.push(a.join(' ')));
    vi.spyOn(console, 'error').mockImplementation((...a) => void lines.push(a.join(' ')));
    const h = harness();
    await h.runner.run(h.ctx);
    expect(lines.length).toBeGreaterThan(0);
    const all = lines.join('\n');
    expect(all).not.toContain(FAKE_VALUE);
    expect(all).not.toContain(FILE_NAME);
    expect(all).not.toContain('aws-access-token');
    expect(all).not.toContain('AKIA');
  });

  describe('semgrep CWE-798 merge', () => {
    const semgrepReport = (lines: number[]) =>
      JSON.stringify({
        version: '1.95.0',
        errors: [],
        results: lines.map((l) => ({
          check_id: 'rules.js.hardcoded-token',
          path: `/scan/${FILE_NAME}`,
          start: { line: l },
          end: { line: l },
          extra: {
            message: `found ${FAKE_VALUE}`,
            severity: 'ERROR',
            lines: `key = ${FAKE_VALUE}`,
            metadata: { cwe: ['CWE-798: Use of Hard-coded Credentials'], confidence: 'HIGH' },
          },
        })),
      });

    const withSemgrep = (semLines: number[], gitCount = 1) =>
      harness({
        rulesDirExists: async () => true,
        runContainer: async (o) => {
          if (o.image.includes('semgrep')) {
            await writeFile(join(o.outDir, 'semgrep.json'), semgrepReport(semLines));
          } else {
            await writeFile(join(o.outDir, 'gitleaks.json'), reportJson(gitCount));
          }
          return { exitCode: 0, durationMs: 5, stderrTail: '' };
        },
      });

    it('deduplicates a gitleaks and semgrep hit on the same line into one finding with the gitleaks identity', async () => {
      const h = withSemgrep([3]);
      const result = await h.runner.run(h.ctx);
      const all = h.posted.flatMap((p) => p.body.findings);
      expect(all).toHaveLength(1);
      expect(all[0]).toMatchObject({ scanner: 'gitleaks', ruleId: 'aws-access-token', moduleId: '06' });
      expect(h.posted.every((p) => p.body.scanner === 'gitleaks')).toBe(true);
      expect(result.summary).toMatchObject({ findingsCount: 1, semgrepSecretsAssessed: true });
    });

    it('keeps a semgrep-only finding as module 06, posted under scanner semgrep, masked and without raw', async () => {
      const h = withSemgrep([40]);
      await h.runner.run(h.ctx);
      const sg = h.posted.find((p) => p.body.scanner === 'semgrep');
      expect(sg?.body.moduleId).toBe('06');
      const f = sg!.body.findings[0]!;
      expect(f).toMatchObject({ moduleId: '06', ruleId: 'semgrep-hardcoded-token', line: 40 });
      expect(isMaskedSnippet(f.evidence?.snippet)).toBe(true);
      expect(f.raw).toBeUndefined();
      expect(f.fingerprint).toBeUndefined();
      expect(JSON.stringify(h.posted)).not.toContain(FAKE_VALUE);
      expect(h.posted.flatMap((p) => p.body.findings)).toHaveLength(2);
    });

    it('falls back to gitleaks only and says so when the semgrep rules are missing or semgrep fails', async () => {
      const noRules = harness({ rulesDirExists: async () => false });
      const r1 = await noRules.runner.run(noRules.ctx);
      expect(r1.outcome).toBe('completed');
      expect(r1.summary).toMatchObject({ findingsCount: 1, semgrepSecretsAssessed: false, semgrepSecretsSkipReason: 'rules_missing' });

      const failing = harness({
        rulesDirExists: async () => true,
        runContainer: async (o) => {
          if (o.image.includes('semgrep')) return { exitCode: 2, durationMs: 1, stderrTail: FAKE_VALUE };
          await writeFile(join(o.outDir, 'gitleaks.json'), reportJson());
          return { exitCode: 0, durationMs: 1, stderrTail: '' };
        },
      });
      const r2 = await failing.runner.run(failing.ctx);
      expect(r2.summary).toMatchObject({ findingsCount: 1, semgrepSecretsAssessed: false, semgrepSecretsSkipReason: 'scanner_failed' });
      expect(JSON.stringify(r2)).not.toContain(FAKE_VALUE);
    });
  });
});
