import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gitleaksAdapter } from '@audit/scanners';
import {
  FindingsIngestRequestSchema,
  deriveGitHistoryCheck,
  isMaskedSnippet,
  type FindingsIngestRequest,
} from '@audit/shared';
import { ApiError, type ApiClient } from '../api-client.js';
import { ModuleError } from '../runner.js';
import { ContainerError, buildScannerArgs, type RunScannerOpts } from '../sandbox/container.js';
import {
  MAX_HISTORY_FINDINGS,
  parseHistoryReport,
  runSecretsHistory,
  type HistoryConfig,
  type HistoryRunContext,
  type SecretsHistoryDeps,
} from './secrets-history.js';

// Obviously fake values standing in for what gitleaks would hold if redaction were off, plus the personal data
// a git report carries. None of it may reach the API, the summary or the logs.
const FAKE_VALUE = 'FAKE-NOT-A-REAL-SECRET-0123456789abcdef';
const FAKE_AUTHOR = 'Fake Author Name';
const FAKE_EMAIL = 'fake.author@example.invalid';
const FAKE_MESSAGE = 'remove the key we committed by mistake';
const SHA = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
const KEY = 'tenants/11111111-1111-4111-8111-111111111111/snapshots/22222222-2222-4222-8222-222222222222.history.bundle';

const record = (over: Record<string, unknown> = {}) => ({
  RuleID: 'aws-access-token',
  Description: 'AWS Access Key',
  File: 'config/private-settings.env',
  StartLine: 3,
  EndLine: 3,
  Commit: SHA,
  Author: FAKE_AUTHOR,
  Email: FAKE_EMAIL,
  Message: FAKE_MESSAGE,
  Date: '2024-01-01T00:00:00Z',
  Secret: FAKE_VALUE,
  Match: `key = ${FAKE_VALUE}`,
  Line: `key = ${FAKE_VALUE}`,
  Fingerprint: `${SHA}:config/private-settings.env:aws-access-token:3`,
  ...over,
});

let tmpRoot: string;
beforeEach(async () => {
  tmpRoot = await mkdtemp(join(tmpdir(), 'secrets-history-test-'));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(tmpRoot, { recursive: true, force: true });
});

interface Plan {
  report?: unknown[] | string | null; // null = write no report
  status?: unknown | null; // null = write no status file
  exitCode?: number;
  imageMissing?: boolean;
  downloadThrows?: boolean;
  runThrows?: unknown;
  postThrows?: unknown;
}

function harness(plan: Plan = {}, ctxOver: Partial<HistoryRunContext> = {}) {
  const posted: FindingsIngestRequest[] = [];
  const runCalls: RunScannerOpts[] = [];
  const downloads: string[] = [];
  const api = {
    postFindings: async (_id: string, body: FindingsIngestRequest) => {
      if (plan.postThrows) throw plan.postThrows;
      posted.push(body);
      return { inserted: body.findings.length };
    },
  } as unknown as ApiClient;

  const cfg: HistoryConfig = {
    AUDIT_TMP_DIR: tmpRoot,
    DOCKER_BIN: 'docker',
    SCANNER_IMAGE_GITLEAKS_GIT: 'audit-scanner-gitleaks-git:local',
    S3_ENDPOINT: 'http://localhost:9000',
    S3_ACCESS_KEY: 'fake',
    S3_SECRET_KEY: 'fake',
    S3_REGION: 'us-east-1',
    S3_BUCKET_WORKSPACES: 'workspaces',
  };
  const deps: Partial<SecretsHistoryDeps> = {
    loadConfig: () => cfg,
    imageExists: async () => !plan.imageMissing,
    getImageLabel: async () => '8.21.2',
    downloadBundle: async (_c, key, dest) => {
      if (plan.downloadThrows) throw new Error(`s3 failed for ${FAKE_VALUE}`);
      downloads.push(key);
      await writeFile(dest, '# v2 git bundle\n');
    },
    runContainer: async (o) => {
      runCalls.push(o);
      if (plan.runThrows) throw plan.runThrows;
      if (plan.status !== null) {
        await writeFile(join(o.outDir, 'git-status.json'), JSON.stringify(plan.status ?? { status: 'ok', commitCount: 7 }));
      }
      if (plan.report !== null) {
        const r = plan.report ?? [record()];
        await writeFile(join(o.outDir, 'gitleaks-git.json'), typeof r === 'string' ? r : JSON.stringify(r));
      }
      return { exitCode: plan.exitCode ?? 0, durationMs: 5, stderrTail: '' };
    },
    adapter: gitleaksAdapter,
  };
  const ctx: HistoryRunContext = {
    auditId: 'audit-1',
    orgId: 'org-1',
    workspaceDir: async () => '/unused',
    signal: new AbortController().signal,
    report: () => undefined,
    api,
    historyObjectKey: KEY,
    ...ctxOver,
  };
  return { ctx, deps, posted, runCalls, downloads };
}

const leftovers = async () => (await readdir(tmpRoot)).filter((n) => n.startsWith('scan06h-'));

describe('runSecretsHistory: no bundle', () => {
  it.each([[null], [undefined], ['']])('returns no_history for key %j without touching docker, S3 or the API', async (key) => {
    const h = harness({}, { historyObjectKey: key as string | null | undefined });
    const r = await runSecretsHistory(h.ctx, h.deps);
    expect(r.status).toBe('no_history');
    expect(r.summary).toEqual({ gitHistoryAssessed: false, gitHistoryStatus: 'no_history' });
    expect(h.runCalls).toHaveLength(0);
    expect(h.downloads).toHaveLength(0);
    expect(h.posted).toHaveLength(0);
    // The API turns this into not_assessed with the fixed reason code, never passed.
    const v = deriveGitHistoryCheck({ moduleStatus: 'completed', moduleReasonCode: null, moduleReason: null, summary: r.summary, historyFindingCount: 0 });
    expect(v).toMatchObject({ outcome: 'not_assessed', reasonCode: 'no_git_history_in_upload' });
  });
});

describe('runSecretsHistory: masking', () => {
  it('posts masked, fixed-text findings and nothing from the report beyond rule, file, line and commit', async () => {
    const logs: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => void logs.push(a.join(' ')));
    vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => void logs.push(a.join(' ')));
    const h = harness();
    const r = await runSecretsHistory(h.ctx, h.deps);

    expect(r.status).toBe('assessed');
    expect(h.posted).toHaveLength(1);
    const body = h.posted[0]!;
    expect(body).toMatchObject({ moduleId: '06', scanner: 'gitleaks', scannerVersion: '8.21.2' });
    // The real ingest schema (masking rules, rule id shape, secret-looking text) accepts it.
    expect(FindingsIngestRequestSchema.safeParse(body).success).toBe(true);

    const f = body.findings[0]!;
    expect(f.ruleId).toBe('hist-aws-access-token');
    expect(f.title).toBe('AWS access key in code (git history)');
    expect(f.file).toBe('config/private-settings.env');
    expect(f.line).toBe(3);
    expect(f.evidence).toEqual({ masked: true, snippet: 'AKIA************' });
    expect(isMaskedSnippet(f.evidence?.snippet)).toBe(true);
    expect(f.description).toContain('in git history (commit a1b2c3d)');
    expect(f).not.toHaveProperty('raw');
    expect(f).not.toHaveProperty('fingerprint');

    const everything = JSON.stringify({ body, summary: r.summary }) + logs.join('\n');
    for (const forbidden of [FAKE_VALUE, FAKE_AUTHOR, FAKE_EMAIL, FAKE_MESSAGE, SHA]) {
      expect(everything).not.toContain(forbidden);
    }
    // Not even a 12-character prefix of the full commit id.
    expect(everything).not.toContain(SHA.slice(0, 12));
  });

  it('maps unknown rules to hist-unknown and keeps the generic-rule severity downgrade', async () => {
    const h = harness({ report: [record({ RuleID: 'Some Weird Rule! <script>' }), record({ RuleID: 'generic-api-key', StartLine: 9, EndLine: 9 })] });
    await runSecretsHistory(h.ctx, h.deps);
    const byLine = Object.fromEntries(h.posted[0]!.findings.map((f) => [f.line, f]));
    expect(byLine[3]!.ruleId).toBe('hist-unknown');
    expect(byLine[3]!.title).not.toContain('<script>');
    expect(byLine[9]).toMatchObject({ ruleId: 'hist-generic-api-key', severity: 'medium', confidence: 'potential' });
  });

  it('omits the commit when the report gives something that is not a 40-hex id', async () => {
    const h = harness({ report: [record({ Commit: 'not a sha with FAKE-NOT-A-REAL-SECRET text' })] });
    await runSecretsHistory(h.ctx, h.deps);
    const f = h.posted[0]!.findings[0]!;
    expect(f.description).toContain('in git history.');
    expect(f.description).not.toContain('FAKE');
  });

  it('de-duplicates identical rule/file/line/commit records and orders results deterministically', async () => {
    const h = harness({ report: [record({ StartLine: 8 }), record({ StartLine: 2 }), record({ StartLine: 8 })] });
    await runSecretsHistory(h.ctx, h.deps);
    expect(h.posted[0]!.findings.map((f) => f.line)).toEqual([2, 8]);
  });

  it('caps the stored findings at one request and says so', async () => {
    const many = Array.from({ length: MAX_HISTORY_FINDINGS + 25 }, (_, i) => record({ StartLine: i + 1, EndLine: i + 1 }));
    const h = harness({ report: many });
    const r = await runSecretsHistory(h.ctx, h.deps);
    expect(h.posted).toHaveLength(1);
    expect(h.posted[0]!.findings).toHaveLength(MAX_HISTORY_FINDINGS);
    expect(r.findingsCount).toBe(MAX_HISTORY_FINDINGS);
    expect(r.summary.gitHistoryFindingsTruncated).toBe(true);
  });
});

describe('runSecretsHistory: sandbox', () => {
  it('runs the git image with no network, the bundle dir read-only and cleans its job dir', async () => {
    const h = harness();
    await runSecretsHistory(h.ctx, h.deps);
    expect(h.runCalls).toHaveLength(1);
    const o = h.runCalls[0]!;
    expect(o.image).toBe('audit-scanner-gitleaks-git:local');
    const args = buildScannerArgs(o);
    expect(args[args.indexOf('--network') + 1]).toBe('none');
    expect(args).toContain('--read-only');
    expect(args.some((a) => a.includes('target=/scan,readonly'))).toBe(true);
    expect(o.targetDir.replace(/\\/g, '/')).toMatch(/\/in$/);
    expect(await leftovers()).toEqual([]);
  });
});

describe('runSecretsHistory: outcome only becomes passed/failed when a bundle was really scanned', () => {
  const check = (summary: unknown, historyFindingCount: number) =>
    deriveGitHistoryCheck({ moduleStatus: 'completed', moduleReasonCode: null, moduleReason: null, summary, historyFindingCount });

  it('no findings -> assessed -> passed (worded as assessed scope)', async () => {
    const h = harness({ report: [] });
    const r = await runSecretsHistory(h.ctx, h.deps);
    expect(r.status).toBe('assessed');
    expect(h.posted).toHaveLength(0); // nothing to post
    expect(r.summary).toMatchObject({ gitHistoryAssessed: true, gitHistoryStatus: 'assessed', gitHistoryFindingsCount: 0, gitHistoryCommitCount: 7 });
    const v = check(r.summary, 0);
    expect(v.outcome).toBe('passed');
    expect(v.reason).toMatch(/assessed history/);
  });

  it('an empty report file also means assessed with zero findings (gitleaks writes nothing when clean)', async () => {
    const h = harness({ report: '' });
    const r = await runSecretsHistory(h.ctx, h.deps);
    expect(r.status).toBe('assessed');
    expect(check(r.summary, 0).outcome).toBe('passed');
  });

  it('findings -> failed', async () => {
    const h = harness();
    const r = await runSecretsHistory(h.ctx, h.deps);
    expect(check(r.summary, r.findingsCount).outcome).toBe('failed');
  });

  it('records a truncated history from the run spec', async () => {
    const h = harness({ report: [] }, { historyTruncated: true });
    const r = await runSecretsHistory(h.ctx, h.deps);
    expect(r.summary.gitHistoryTruncated).toBe(true);
    expect(check(r.summary, 0).reason).toMatch(/most recent commits/);
  });

  const broken: [string, Plan][] = [
    ['image not built', { imageMissing: true }],
    ['bundle download fails', { downloadThrows: true }],
    ['container exits non-zero', { exitCode: 2 }],
    ['container cannot start', { runThrows: new ContainerError('unreachable', 'x') }],
    ['container times out', { runThrows: new ContainerError('timeout', 'x') }],
    ['no status file', { status: null }],
    ['status says error', { status: { status: 'error', reason: 'bundle_invalid' } }],
    ['status is malformed', { status: { status: 'ok', commitCount: 'many' } }],
    ['no report file', { report: null }],
    ['report is not JSON', { report: `{ not json ${FAKE_VALUE}` }],
    ['report is not an array', { report: '{"a":1}' }],
    ['API rejects the findings', { postThrows: new ApiError(400, 'unmasked_evidence') }],
    ['API unreachable', { postThrows: new Error('network') }],
  ];
  it.each(broken)('%s -> failed -> check is error, never passed or not_assessed', async (_n, plan) => {
    const logs: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => void logs.push(a.join(' ')));
    vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => void logs.push(a.join(' ')));
    const h = harness(plan);
    const r = await runSecretsHistory(h.ctx, h.deps);
    expect(r.status).toBe('failed');
    expect(r.summary).toEqual({ gitHistoryAssessed: false, gitHistoryStatus: 'failed' });
    expect(check(r.summary, 0)).toMatchObject({ outcome: 'error', reasonCode: 'scanner_error' });
    // Failure text never echoes thrown or report text.
    expect(logs.join('\n')).not.toContain(FAKE_VALUE);
    expect(await leftovers()).toEqual([]);
  });

  it('rejects a bundle key of an unexpected shape without reading anything', async () => {
    for (const bad of ['../etc/passwd', 'tenants/x/snapshots/y.tar.gz', `${KEY}/../x`, 'tenants/11111111-1111-4111-8111-111111111111/snapshots/22222222-2222-4222-8222-222222222222.tar.gz']) {
      const h = harness({}, { historyObjectKey: bad });
      const r = await runSecretsHistory(h.ctx, h.deps);
      expect(r.status).toBe('failed');
      expect(h.downloads).toHaveLength(0);
      expect(h.runCalls).toHaveLength(0);
    }
  });

  it('never reports passed when the module itself did not complete, whatever the summary says', async () => {
    const h = harness({ report: [] });
    const r = await runSecretsHistory(h.ctx, h.deps);
    const v = deriveGitHistoryCheck({ moduleStatus: 'error', moduleReasonCode: 'scanner_error', moduleReason: 'x', summary: r.summary, historyFindingCount: 0 });
    expect(v.outcome).toBe('error');
  });
});

describe('runSecretsHistory: cancellation', () => {
  it('throws a ModuleError when already cancelled and does no work', async () => {
    const ac = new AbortController();
    ac.abort();
    const h = harness({}, { signal: ac.signal });
    await expect(runSecretsHistory(h.ctx, h.deps)).rejects.toBeInstanceOf(ModuleError);
    expect(h.downloads).toHaveLength(0);
    expect(h.runCalls).toHaveLength(0);
  });

  it('throws a ModuleError when the container is aborted mid-run, and cleans up', async () => {
    const h = harness({ runThrows: new ContainerError('aborted', 'x') });
    await expect(runSecretsHistory(h.ctx, h.deps)).rejects.toBeInstanceOf(ModuleError);
    expect(await leftovers()).toEqual([]);
  });
});

describe('parseHistoryReport', () => {
  it('treats null and empty text as no findings', () => {
    expect(parseHistoryReport('null', gitleaksAdapter, '8.21.2')).toEqual({ findings: [], total: 0 });
    expect(parseHistoryReport('  ', gitleaksAdapter, '8.21.2')).toEqual({ findings: [], total: 0 });
  });

  it('ignores records without a file and non-objects', () => {
    const r = parseHistoryReport(JSON.stringify([record({ File: '' }), null, 5, 'x', record()]), gitleaksAdapter, '8.21.2');
    expect(r.findings).toHaveLength(1);
  });

  it('normalises backslashes and leading slashes in paths', () => {
    const r = parseHistoryReport(JSON.stringify([record({ File: '\\win\\style\\path.env' })]), gitleaksAdapter, '8.21.2');
    expect(r.findings[0]!.file).toBe('win/style/path.env');
  });

  it('throws errors that do not quote the report', () => {
    for (const text of [`not json ${FAKE_VALUE}`, `{"x":"${FAKE_VALUE}"}`]) {
      try {
        parseHistoryReport(text, gitleaksAdapter, '8.21.2');
        throw new Error('should have thrown');
      } catch (e) {
        expect((e as Error).message).not.toContain(FAKE_VALUE);
      }
    }
  });
});
