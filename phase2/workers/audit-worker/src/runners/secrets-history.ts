// Secrets in git history (module 06, check 'secrets_in_git_history'; Phase 2).
//
// Called by the secrets runner AFTER the file scan (see phase2/integration/a4-worker-github-ingest.md):
//   const h = await runSecretsHistory({ ...ctx, historyObjectKey: spec.historyObjectKey ... });
//   summary = { ...summary, ...h.summary };      // h.summary replaces the fixed gitHistoryAssessed: false
//
// It never throws because of the history scan itself (a broken history scan must not hide the result of the file
// scan); it returns status 'failed' instead, which the API turns into an 'error' check. It throws a ModuleError
// only for cancellation, because then the whole module is being stopped.
//
// Masking rules are the same as for files (four layers, see workers/scanners/gitleaks/README.md):
//  - gitleaks runs with --redact=100 inside a network-none container (scan-git.sh);
//  - only RuleID, File, StartLine, EndLine and Commit are ever read from a report record. Secret, Match, Line,
//    Author, Email, Message and Date are not declared, so no code path can copy them;
//  - title and description are fixed text (shared historyTitle/historyDescription); the description may name the
//    SHORT commit id only, because a commit id is not a secret;
//  - evidence is the fixed mask from the gitleaks adapter; no `raw`, no `fingerprint`.
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Transform } from 'node:stream';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { gitleaksAdapter } from '@audit/scanners';
import {
  historyDescription,
  historyRuleId,
  historyTitle,
  type FindingsIngestRequest,
  type GitHistorySummary,
  type NormalizedFinding,
  type ScannerAdapter,
} from '@audit/shared';
import { z } from 'zod';
import { ApiError } from '../api-client.js';
import { log, logError } from '../log.js';
import { ModuleError, type ModuleRunContext } from '../runner.js';
import {
  ContainerError,
  getImageLabel,
  imageExists,
  runScannerContainer,
  type RunScannerOpts,
} from '../sandbox/container.js';

export const HISTORY_VERSION_LABEL = 'org.audit.scanner.version';
/** One findings request holds at most 5000 findings (MAX_FINDINGS_PER_INGEST); history findings are capped to one request. */
export const MAX_HISTORY_FINDINGS = 5000;
/** Same cap as the clone step (workers/github-clone/clone.sh) and the ingest job. */
export const MAX_BUNDLE_BYTES = 1024 * 1048576;
/** The report is read into memory; refuse absurd sizes (a report of 5000+ records is a few MB). */
const MAX_REPORT_BYTES = 256 * 1048576;
const HISTORY_TIMEOUT_MS = 15 * 60 * 1000;

const BUNDLE_KEY_RE = /^tenants\/[0-9a-f-]{36}\/snapshots\/[0-9a-f-]{36}\.history\.bundle$/;

export interface HistoryConfig {
  AUDIT_TMP_DIR: string;
  DOCKER_BIN: string;
  /** Image built from workers/scanners/gitleaks/Dockerfile.git. */
  SCANNER_IMAGE_GITLEAKS_GIT: string;
  S3_ENDPOINT: string;
  S3_ACCESS_KEY: string;
  S3_SECRET_KEY: string;
  S3_REGION: string;
  S3_BUCKET_WORKSPACES: string;
}

const HistoryEnvSchema = z.object({
  AUDIT_TMP_DIR: z.string().min(1).default('./.cache/audit'),
  DOCKER_BIN: z.string().min(1).default('docker'),
  SCANNER_IMAGE_GITLEAKS_GIT: z.string().min(1).default('audit-scanner-gitleaks-git:local'),
  S3_ENDPOINT: z.string().url(),
  S3_ACCESS_KEY: z.string().min(1),
  S3_SECRET_KEY: z.string().min(1),
  S3_REGION: z.string().min(1).default('us-east-1'),
  S3_BUCKET_WORKSPACES: z.string().min(1).default('workspaces'),
});

export function loadHistoryConfig(env: NodeJS.ProcessEnv = process.env): HistoryConfig {
  const parsed = HistoryEnvSchema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Invalid history scan configuration: ${parsed.error.issues.map((i) => i.path.join('.')).join(', ')}`);
  }
  return parsed.data;
}

/** The runner context plus what the run spec says about the snapshot's history bundle. */
export interface HistoryRunContext extends ModuleRunContext {
  /** snapshots.history_object_key of the audited snapshot, or null/undefined when none was stored. */
  historyObjectKey?: string | null;
  /** snapshots history truncated flag (the history was longer than the commit cap). Recorded in the summary so the check can say so. */
  historyTruncated?: boolean | null;
}

export interface SecretsHistoryResult {
  status: GitHistorySummary['gitHistoryStatus'];
  /** History findings posted. */
  findingsCount: number;
  /** Merge into the secrets module's result summary. */
  summary: GitHistorySummary & Record<string, unknown>;
}

export interface SecretsHistoryDeps {
  loadConfig: () => HistoryConfig;
  imageExists: (image: string, d: { dockerBin: string }) => Promise<boolean>;
  getImageLabel: (image: string, label: string, d: { dockerBin: string }) => Promise<string | null>;
  /** Streams the bundle object to destPath (never more than maxBytes). */
  downloadBundle: (cfg: HistoryConfig, key: string, destPath: string, maxBytes: number) => Promise<void>;
  runContainer: (o: RunScannerOpts) => Promise<{ exitCode: number; durationMs: number; stderrTail: string }>;
  adapter: ScannerAdapter;
}

class SizeCapError extends Error {}

export async function downloadBundleFromS3(cfg: HistoryConfig, key: string, destPath: string, maxBytes: number): Promise<void> {
  const s3 = new S3Client({
    endpoint: cfg.S3_ENDPOINT,
    region: cfg.S3_REGION,
    forcePathStyle: true, // required for MinIO
    credentials: { accessKeyId: cfg.S3_ACCESS_KEY, secretAccessKey: cfg.S3_SECRET_KEY },
  });
  try {
    const obj = await s3.send(new GetObjectCommand({ Bucket: cfg.S3_BUCKET_WORKSPACES, Key: key }));
    if (!obj.Body) throw new Error('bundle object has no body');
    let seen = 0;
    const cap = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        seen += chunk.length;
        if (seen > maxBytes) cb(new SizeCapError('bundle exceeds size cap'));
        else cb(null, chunk);
      },
    });
    // 0o644 so the container's uid (65532) can read it through the read-only mount.
    await pipeline(obj.Body as Readable, cap, createWriteStream(destPath, { mode: 0o644 }));
  } finally {
    s3.destroy();
  }
}

const defaultDeps: SecretsHistoryDeps = {
  loadConfig: () => loadHistoryConfig(),
  imageExists,
  getImageLabel,
  downloadBundle: downloadBundleFromS3,
  runContainer: runScannerContainer,
  adapter: gitleaksAdapter,
};

const GitStatusSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('ok'), commitCount: z.number().int().min(0).max(10_000_000) }),
  z.object({ status: z.literal('error'), reason: z.string().max(40) }),
]);

/**
 * One record of `gitleaks git ... --report-format json`. Only these fields are declared on purpose; the raw
 * file also holds Secret, Match, Line, Author, Email, Message, Date and Fingerprint, which are never read.
 */
interface HistoryRecord {
  RuleID?: unknown;
  File?: unknown;
  StartLine?: unknown;
  EndLine?: unknown;
  Commit?: unknown;
}

/**
 * Turns report text into masked findings. Pure and exported for tests. Reuses the gitleaks adapter for
 * title/severity/confidence/mask so the file scan and the history scan can never disagree about a rule, then
 * overrides the rule id, title and description.
 * Returns also how many distinct findings existed before the cap.
 */
export function parseHistoryReport(
  rawReport: string,
  adapter: ScannerAdapter,
  scannerVersion: string,
): { findings: NormalizedFinding[]; total: number } {
  if (rawReport.trim() === '') return { findings: [], total: 0 };
  let data: unknown;
  try {
    data = JSON.parse(rawReport);
  } catch {
    // The JSON.parse message can quote report text; drop it.
    throw new Error('history report is not valid JSON');
  }
  if (data === null) return { findings: [], total: 0 };
  if (!Array.isArray(data)) throw new Error('history report is not an array');

  const seen = new Set<string>();
  const out: NormalizedFinding[] = [];
  for (const item of data as HistoryRecord[]) {
    if (!item || typeof item !== 'object') continue;
    if (typeof item.File !== 'string' || item.File.trim() === '') continue;
    // In git mode gitleaks reports paths relative to the repository root. The adapter expects '/scan/<path>'.
    const rel = item.File.replace(/\\/g, '/').replace(/^\/+/, '');
    const [base] = adapter.parse(
      [{ RuleID: item.RuleID, File: `/scan/${rel}`, StartLine: item.StartLine, EndLine: item.EndLine }],
      { targetRoot: '/scan' },
    );
    if (!base) continue;
    const commit = typeof item.Commit === 'string' && /^[0-9a-f]{40}$/.test(item.Commit) ? item.Commit : null;

    const key = `${base.ruleId}\0${base.file}\0${base.line ?? 0}\0${commit ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);

    // Explicit field list: nothing from the adapter's record or the report is spread through by accident.
    out.push({
      scanner: 'gitleaks',
      scannerVersion,
      ruleId: historyRuleId(base.ruleId),
      moduleId: '06',
      title: historyTitle(base.title),
      description: historyDescription(commit),
      severity: base.severity,
      confidence: base.confidence,
      file: base.file,
      line: base.line,
      endLine: base.endLine,
      cwe: base.cwe,
      evidence: base.evidence, // fixed mask, built from the RULE (never from a value)
    });
  }

  // Deterministic order so repeated runs (and idempotent inserts) are stable.
  out.sort(
    (a, b) =>
      cmp(a.file ?? '', b.file ?? '') || (a.line ?? 0) - (b.line ?? 0) || cmp(a.ruleId, b.ruleId) || cmp(a.description ?? '', b.description ?? ''),
  );
  return { findings: out.slice(0, MAX_HISTORY_FINDINGS), total: out.length };
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

const noHistory = (): SecretsHistoryResult => ({
  status: 'no_history',
  findingsCount: 0,
  summary: { gitHistoryAssessed: false, gitHistoryStatus: 'no_history' },
});

const failed = (): SecretsHistoryResult => ({
  status: 'failed',
  findingsCount: 0,
  summary: { gitHistoryAssessed: false, gitHistoryStatus: 'failed' },
});

/**
 * Runs the history scan for the audited snapshot.
 * - no bundle for the snapshot: status 'no_history' (the check stays not_assessed, reason code
 *   'no_git_history_in_upload');
 * - scan ran and findings (possibly none) were delivered: status 'assessed' (check passed/failed);
 * - anything broke: status 'failed' (check 'error'); the caller keeps its file-scan result.
 */
export async function runSecretsHistory(
  ctx: HistoryRunContext,
  overrides: Partial<SecretsHistoryDeps> = {},
): Promise<SecretsHistoryResult> {
  const deps = { ...defaultDeps, ...overrides };
  const key = ctx.historyObjectKey;
  if (key === null || key === undefined || key === '') return noHistory();

  const abortIfCancelled = (): void => {
    if (ctx.signal.aborted) throw new ModuleError('tool', 'Scan cancelled');
  };
  abortIfCancelled();

  // The key comes from the API, but it is used to read an object with the worker's credentials: only the exact
  // shape of our own keys is accepted.
  if (!BUNDLE_KEY_RE.test(key)) {
    logError('history scan: unexpected bundle key', { auditId: ctx.auditId });
    return failed();
  }

  let cfg: HistoryConfig;
  try {
    cfg = deps.loadConfig();
  } catch {
    logError('history scan: configuration invalid', { auditId: ctx.auditId });
    return failed();
  }
  const docker = { dockerBin: cfg.DOCKER_BIN };

  let scannerVersion: string | null = null;
  try {
    if (!(await deps.imageExists(cfg.SCANNER_IMAGE_GITLEAKS_GIT, docker))) {
      logError('history scan: scanner image not built', { auditId: ctx.auditId });
      return failed();
    }
    scannerVersion = await deps.getImageLabel(cfg.SCANNER_IMAGE_GITLEAKS_GIT, HISTORY_VERSION_LABEL, docker);
  } catch {
    logError('history scan: docker not reachable', { auditId: ctx.auditId });
    return failed();
  }
  const version = scannerVersion ?? 'unknown';

  // Per-run job dir (0700). inDir holds only the bundle (mounted read-only); outDir is the container's only
  // writable mount (0777 so uid 65532 can write; chmod defeats the umask).
  const jobDir = await mkdtemp(join(resolve(cfg.AUDIT_TMP_DIR), 'scan06h-'));
  try {
    await chmod(jobDir, 0o700);
    const inDir = join(jobDir, 'in');
    const outDir = join(jobDir, 'out');
    await mkdir(inDir, { mode: 0o755 });
    await chmod(inDir, 0o755);
    await mkdir(outDir, { mode: 0o777 });
    await chmod(outDir, 0o777);

    try {
      await deps.downloadBundle(cfg, key, join(inDir, 'history.bundle'), MAX_BUNDLE_BYTES);
    } catch {
      logError('history scan: bundle download failed', { auditId: ctx.auditId });
      abortIfCancelled();
      return failed();
    }
    abortIfCancelled();

    let run: { exitCode: number; durationMs: number };
    try {
      run = await deps.runContainer({
        image: cfg.SCANNER_IMAGE_GITLEAKS_GIT,
        name: `audit-scan-06h-${randomUUID().slice(0, 12)}`,
        targetDir: inDir, // mounted read-only at /scan, no network (buildScannerArgs always sets --network none)
        outDir,
        memory: '2g', // unverified: history scans of large repositories need more than the 1g default
        timeoutMs: HISTORY_TIMEOUT_MS,
        signal: ctx.signal,
        dockerBin: cfg.DOCKER_BIN,
      });
    } catch (e) {
      if (e instanceof ContainerError && e.kind === 'aborted') throw new ModuleError('tool', 'Scan cancelled');
      logError('history scan: container failed', { auditId: ctx.auditId, kind: e instanceof ContainerError ? e.kind : 'unknown' });
      return failed();
    }
    // scan-git.sh always exits 0 after writing git-status.json; anything else is a failure.
    if (run.exitCode !== 0) {
      logError('history scan: container exit code', { auditId: ctx.auditId, exitCode: run.exitCode });
      return failed();
    }

    // Status file first: a missing or 'error' status is a failure, never an implicit "no findings".
    let commitCount: number;
    try {
      const st = GitStatusSchema.safeParse(JSON.parse(await readFile(join(outDir, 'git-status.json'), 'utf8')));
      if (!st.success || st.data.status !== 'ok') {
        logError('history scan: scanner reported an error', { auditId: ctx.auditId });
        return failed();
      }
      commitCount = st.data.commitCount;
    } catch {
      logError('history scan: no status file', { auditId: ctx.auditId });
      return failed();
    }

    let findings: NormalizedFinding[];
    let total: number;
    try {
      const reportPath = join(outDir, 'gitleaks-git.json');
      if ((await stat(reportPath)).size > MAX_REPORT_BYTES) throw new Error('report too large');
      let rawReport = await readFile(reportPath, 'utf8');
      ({ findings, total } = parseHistoryReport(rawReport, deps.adapter, version));
      rawReport = ''; // drop the only in-memory copy of the report as early as possible
    } catch {
      // Parser error text is not forwarded or logged (it could quote report content).
      logError('history scan: report could not be read', { auditId: ctx.auditId });
      return failed();
    }
    abortIfCancelled();

    // Post. Idempotent on the API side (ON CONFLICT DO NOTHING), so a retried module cannot duplicate.
    try {
      if (findings.length > 0) {
        const body: FindingsIngestRequest = { moduleId: '06', scanner: 'gitleaks', scannerVersion: version, findings };
        await ctx.api.postFindings(ctx.auditId, body);
      }
    } catch (e) {
      // 400 (unmasked evidence) / 403 / 409 are final; network trouble is not worth failing the whole module for.
      logError('history scan: findings not delivered', { auditId: ctx.auditId, status: e instanceof ApiError ? e.status : 'network' });
      return failed();
    }

    // commitCount is what the scanner itself saw. Whether the bundle was cut at the commit cap is known to the
    // clone step; it reaches us through the run spec (ctx.historyTruncated).
    log('history scan finished', { auditId: ctx.auditId, findingsCount: findings.length, commitCount, durationMs: run.durationMs });

    const summary: SecretsHistoryResult['summary'] = {
      gitHistoryAssessed: true,
      gitHistoryStatus: 'assessed',
      gitHistoryFindingsCount: findings.length,
      gitHistoryCommitCount: commitCount,
      gitHistoryScannerVersion: version,
      gitHistoryTruncated: ctx.historyTruncated === true,
      ...(total > findings.length ? { gitHistoryFindingsTruncated: true } : {}),
    };
    return { status: 'assessed', findingsCount: findings.length, summary };
  } finally {
    await rm(jobDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
