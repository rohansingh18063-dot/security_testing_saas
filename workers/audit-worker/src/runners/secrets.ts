import { stat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { gitleaksAdapter, mergeSecretFindings, semgrepAdapter } from '@audit/scanners';
import type { FindingsIngestRequest, NormalizedFinding, ScannerAdapter } from '@audit/shared';
import { ApiError } from '../api-client.js';
import { loadScannerConfig, type ScannerConfig } from '../config.js';
import { log } from '../log.js';
import { runSecretsHistory } from './secrets-history.js';
import { ModuleError, type ModuleRunner, type ModuleRunContext, type ModuleRunResult } from '../runner.js';
import {
  ContainerError,
  getImageLabel,
  imageExists,
  isDaemonUnreachable,
  runScannerContainer,
  type RunScannerOpts,
} from '../sandbox/container.js';

/**
 * Secrets module (06).
 *
 * No secret value is ever handled here: gitleaks runs with --redact (100%, see the Dockerfile),
 * the adapter drops Secret/Match/Line and emits only a fixed mask, and this runner never reads
 * those fields nor logs any finding field (counts, ids and durations only).
 *
 * Honest scope: the uploaded ZIP excludes .git/, so git history is NOT assessed for ZIP snapshots. For GitHub
 * snapshots with a history bundle, runSecretsHistory adds the history result; otherwise the summary records
 * gitHistoryAssessed: false and the API/UI show that check as "not assessed".
 */

export const SECRETS_VERSION_LABEL = 'org.audit.scanner.version';
/** Matches FindingsIngestRequest's max of 5000 findings per request. */
export const FINDINGS_BATCH = 5000;

export interface SecretsRunnerDeps {
  loadConfig: () => ScannerConfig;
  imageExists: (image: string, d: { dockerBin: string }) => Promise<boolean>;
  getImageLabel: (image: string, label: string, d: { dockerBin: string }) => Promise<string | null>;
  runContainer: (o: RunScannerOpts) => Promise<{ exitCode: number; durationMs: number; stderrTail: string }>;
  adapter: ScannerAdapter;
  /** Semgrep adapter used only for CWE-798 findings, which are merged into this module's set. */
  semgrepAdapter: ScannerAdapter;
  /** True when the semgrep rules directory exists. Without it the semgrep half is skipped (gitleaks-only). */
  rulesDirExists: (dir: string) => Promise<boolean>;
}

const defaultDeps: SecretsRunnerDeps = {
  loadConfig: () => loadScannerConfig(),
  imageExists,
  getImageLabel,
  runContainer: runScannerContainer,
  adapter: gitleaksAdapter,
  semgrepAdapter,
  rulesDirExists: async (dir) => {
    try {
      return (await stat(dir)).isDirectory();
    } catch {
      return false;
    }
  },
};

export function createSecretsRunner(overrides: Partial<SecretsRunnerDeps> = {}): ModuleRunner {
  const deps = { ...defaultDeps, ...overrides };
  return {
    moduleId: '06',
    run: (ctx) => runSecrets(ctx, deps),
  };
}

async function runSecrets(ctx: ModuleRunContext, deps: SecretsRunnerDeps): Promise<ModuleRunResult> {
  const cfg = deps.loadConfig();
  const docker = { dockerBin: cfg.DOCKER_BIN };

  // 1. Image and version. A missing image is a setup problem, not a clean result.
  let scannerVersion: string | null;
  try {
    if (!(await deps.imageExists(cfg.SCANNER_IMAGE_GITLEAKS, docker))) {
      throw new ModuleError('tool', 'Scanner image not built');
    }
    scannerVersion = await deps.getImageLabel(cfg.SCANNER_IMAGE_GITLEAKS, SECRETS_VERSION_LABEL, docker);
  } catch (e) {
    throw mapContainerError(e);
  }

  const targetDir = await ctx.workspaceDir();

  // 2. Per-run job dir (0700) holding the output dir. The container user (65532) must be able to
  //    write results, so only the inner output dir is world-writable (0777); chmod defeats the umask.
  const jobDir = await mkdtemp(join(resolve(cfg.AUDIT_TMP_DIR), 'scan06-'));
  try {
    await chmod(jobDir, 0o700);
    const outDir = join(jobDir, 'out');
    await mkdir(outDir, { mode: 0o777 });
    await chmod(outDir, 0o777);

    // 3. Run gitleaks in the sandbox. The orchestrator's timeout aborts ctx.signal; timeoutMs is the
    //    runner's own wall-clock backstop.
    let run;
    try {
      run = await deps.runContainer({
        image: cfg.SCANNER_IMAGE_GITLEAKS,
        name: `audit-scan-06-${randomUUID().slice(0, 12)}`,
        targetDir,
        outDir,
        timeoutMs: SCAN_TIMEOUT_MS,
        signal: ctx.signal,
        dockerBin: cfg.DOCKER_BIN,
      });
    } catch (e) {
      throw mapContainerError(e);
    }

    // The Dockerfile passes --exit-code 0, so "leaks found" is still exit 0; anything else is a failure.
    if (run.exitCode !== 0) {
      // 125 with this text means `docker run` itself could not reach the daemon.
      if (isDaemonUnreachable(run.stderrTail)) throw new ModuleError('infra', 'Docker daemon is not reachable');
      // Exit code only: stderr is not forwarded.
      throw new ModuleError('tool', `Scanner exited with code ${run.exitCode}`);
    }

    // 4. Parse the report. A missing file is an error, never an implicit "no findings".
    let rawReport: string;
    try {
      // NOTE (unverified): on a Linux host the report may be owned by uid 65532 with mode 0600;
      // if the worker cannot read it, widen the umask in the image or run the worker as that group.
      rawReport = await readFile(join(outDir, 'gitleaks.json'), 'utf8');
    } catch {
      throw new ModuleError('tool', 'Scanner produced no report');
    }

    let findings: NormalizedFinding[];
    try {
      findings = deps.adapter.parse(rawReport, { targetRoot: targetDir });
    } catch {
      // The parser error text is not forwarded (it could quote report content).
      throw new ModuleError('tool', 'Scanner report could not be parsed');
    }
    rawReport = ''; // drop the only in-memory copy of the report as early as possible

    // 4b. Semgrep CWE-798 findings (module 06). Best effort: if semgrep cannot run or its report is unusable, the
    //     gitleaks result stands alone and the summary says semgrep was not part of it. Never fatal, never silent.
    const semgrep = await runSemgrepSecrets(ctx, deps, cfg, jobDir, targetDir);
    if (semgrep.findings) findings = mergeSecretFindings(findings, semgrep.findings);

    if (ctx.signal.aborted) throw new ModuleError('tool', 'Scan cancelled');

    // 5. Post to the internal API in batches. The endpoint is idempotent (ON CONFLICT DO NOTHING).
    const version = scannerVersion ?? findings[0]?.scannerVersion ?? 'unknown';
    try {
      // The ingest endpoint stores body.scanner for every row, so findings are grouped by the engine that produced
      // them (merged findings keep the gitleaks identity and therefore go with gitleaks).
      const groups = new Map<string, NormalizedFinding[]>();
      for (const f of findings) groups.set(f.scanner, [...(groups.get(f.scanner) ?? []), f]);
      if (groups.size === 0) groups.set('gitleaks', []);
      for (const [scanner, list] of groups) {
        for (let i = 0; i < list.length; i += FINDINGS_BATCH) {
          const body: FindingsIngestRequest = {
            moduleId: '06',
            scanner,
            scannerVersion: scanner === 'gitleaks' ? version : (list[i]?.scannerVersion ?? 'unknown'),
            findings: list.slice(i, i + FINDINGS_BATCH).map((f) => {
              const { raw: _raw, ...rest } = f; // matched lines never leave the worker
              return { ...rest, scannerVersion: scanner === 'gitleaks' ? version : f.scannerVersion };
            }),
          };
          await ctx.api.postFindings(ctx.auditId, body);
        }
      }
    } catch (e) {
      if (e instanceof ApiError) {
        // 400 unmasked_evidence, 403, 409: retrying cannot help.
        throw new ModuleError('tool', `Findings were rejected by the API (status ${e.status})`);
      }
      throw new ModuleError('infra', 'Could not deliver findings to the API');
    }

    // 6. Git history (GitHub snapshots with a stored bundle). Never throws for scan problems (status 'failed' becomes an
    //    error check in the API); throws ModuleError only on cancel. Without a bundle it returns 'no_history'.
    const history = await runSecretsHistory(ctx);

    log('secrets scan finished', { auditId: ctx.auditId, findingsCount: findings.length, durationMs: run.durationMs });

    return {
      outcome: 'completed',
      summary: {
        scanner: 'gitleaks',
        scannerVersion: version,
        findingsCount: findings.length,
        durationMs: run.durationMs,
        semgrepSecretsAssessed: semgrep.findings !== null,
        ...(semgrep.findings === null ? { semgrepSecretsSkipReason: semgrep.reason } : {}),
        // ZIP snapshots yield gitHistoryAssessed: false, gitHistoryStatus: 'no_history' (shown as not_assessed in the UI).
        ...history.summary,
      },
    };
  } finally {
    await rm(jobDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function runSemgrepSecrets(
  ctx: ModuleRunContext,
  deps: SecretsRunnerDeps,
  cfg: ScannerConfig,
  jobDir: string,
  targetDir: string,
): Promise<{ findings: NormalizedFinding[] | null; reason?: string }> {
  const docker = { dockerBin: cfg.DOCKER_BIN };
  try {
    const rulesDir = resolve(cfg.RULES_DIR);
    if (!(await deps.rulesDirExists(rulesDir))) return { findings: null, reason: 'rules_missing' };
    if (!(await deps.imageExists(cfg.SCANNER_IMAGE_SEMGREP, docker))) return { findings: null, reason: 'image_missing' };
    const outDir = join(jobDir, 'out-semgrep');
    await mkdir(outDir, { mode: 0o777 });
    await chmod(outDir, 0o777);
    const run = await deps.runContainer({
      image: cfg.SCANNER_IMAGE_SEMGREP,
      name: `audit-scan-06sg-${randomUUID().slice(0, 12)}`,
      targetDir,
      outDir,
      extraMounts: [{ host: rulesDir, container: '/rules' }],
      timeoutMs: SCAN_TIMEOUT_MS,
      signal: ctx.signal,
      dockerBin: cfg.DOCKER_BIN,
    });
    if (run.exitCode !== 0) return { findings: null, reason: 'scanner_failed' };
    const parsed: unknown = JSON.parse(await readFile(join(outDir, 'semgrep.json'), 'utf8'));
    return { findings: deps.semgrepAdapter.parse(parsed as object, { targetRoot: targetDir }) };
  } catch {
    // No error text is forwarded (it could quote scanned code).
    return { findings: null, reason: 'scanner_failed' };
  }
}

/** Runner-level wall-clock backstop. The audit-level module timeout normally fires first. */
const SCAN_TIMEOUT_MS = 10 * 60 * 1000;

function mapContainerError(e: unknown): ModuleError {
  if (e instanceof ModuleError) return e;
  if (e instanceof ContainerError) {
    switch (e.kind) {
      case 'unreachable':
        return new ModuleError('infra', 'Docker is not reachable');
      case 'timeout':
        return new ModuleError('timeout', 'Scanner exceeded its time limit');
      case 'aborted':
        return new ModuleError('tool', 'Scan cancelled');
      case 'invalid_option':
        return new ModuleError('tool', 'Scanner configuration is invalid');
    }
  }
  return new ModuleError('tool', 'Scanner failed unexpectedly');
}
