import { randomUUID } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { semgrepAdapter } from '@audit/scanners';
import type { FindingsIngestRequest, NormalizedFinding, ScannerAdapter } from '@audit/shared';
import { ApiError } from '../api-client.js';
import { loadScannerConfig } from '../config.js';
import { log } from '../log.js';
import { ModuleError, type ModuleRunner, type ModuleRunContext, type ModuleRunResult } from '../runner.js';
import {
  ContainerError,
  getImageLabel,
  imageExists,
  isDaemonUnreachable,
  runScannerContainer,
  type RunScannerOpts,
} from '../sandbox/container.js';
import { scanLanguages, type LanguageScan } from './appsec/language-scan.js';
import { breadthRuleOf } from './breadth/breadth-rules.js';

/**
 * AppSec module (01): static analysis with semgrep and the repository's own rules.
 *
 * Sandbox: the container has no network, the workspace is mounted read-only at /scan, the rules are
 * mounted read-only at /rules (never fetched), results go to /out/semgrep.json (see
 * workers/scanners/semgrep/Dockerfile). Scanned code is never executed.
 *
 * Privacy: this runner never logs finding fields (counts, ids and durations only). The adapter keeps the
 * raw semgrep result in `raw` (it contains the matched source lines); that is dropped before posting
 * because for hardcoded-credential rules the line IS a secret.
 *
 * Config: SCANNER_IMAGE_SEMGREP and RULES_DIR are read here from the environment because config.ts is
 * owned by the integrators (see docs/integration/c3-worker-appsec.md).
 */

export const APPSEC_VERSION_LABEL = 'org.audit.scanner.version';
/** Matches FindingsIngestRequest's max of 5000 findings per request. */
export const APPSEC_FINDINGS_BATCH = 5000;
export const DEFAULT_SEMGREP_IMAGE = 'audit-scanner-semgrep:local';
export const DEFAULT_RULES_DIR = './rules/semgrep';
/** Runner-level wall-clock backstop. The audit-level module timeout normally fires first. */
const SCAN_TIMEOUT_MS = 10 * 60 * 1000;

export interface AppSecConfig {
  AUDIT_TMP_DIR: string;
  DOCKER_BIN: string;
  SCANNER_IMAGE_SEMGREP: string;
  RULES_DIR: string;
}

export interface AppSecRunnerDeps {
  loadConfig: () => AppSecConfig;
  imageExists: (image: string, d: { dockerBin: string }) => Promise<boolean>;
  getImageLabel: (image: string, label: string, d: { dockerBin: string }) => Promise<string | null>;
  runContainer: (o: RunScannerOpts) => Promise<{ exitCode: number; durationMs: number; stderrTail: string }>;
  /** True when the rules directory exists and is a directory. */
  rulesDirExists: (dir: string) => Promise<boolean>;
  scanLanguages: (root: string) => Promise<LanguageScan>;
  adapter: ScannerAdapter;
}

function defaultLoadConfig(): AppSecConfig {
  const base = loadScannerConfig(); // AUDIT_TMP_DIR, DOCKER_BIN (validated, with defaults)
  const image = process.env.SCANNER_IMAGE_SEMGREP;
  const rules = process.env.RULES_DIR;
  return {
    AUDIT_TMP_DIR: base.AUDIT_TMP_DIR,
    DOCKER_BIN: base.DOCKER_BIN,
    SCANNER_IMAGE_SEMGREP: image && image.trim() !== '' ? image.trim() : DEFAULT_SEMGREP_IMAGE,
    RULES_DIR: rules && rules.trim() !== '' ? rules.trim() : DEFAULT_RULES_DIR,
  };
}

const defaultDeps: AppSecRunnerDeps = {
  loadConfig: defaultLoadConfig,
  imageExists,
  getImageLabel,
  runContainer: runScannerContainer,
  rulesDirExists: async (dir) => {
    try {
      return (await stat(dir)).isDirectory();
    } catch {
      return false;
    }
  },
  scanLanguages,
  adapter: semgrepAdapter,
};

export function createAppSecRunner(overrides: Partial<AppSecRunnerDeps> = {}): ModuleRunner {
  const deps = { ...defaultDeps, ...overrides };
  return {
    moduleId: '01',
    run: (ctx) => runAppSec(ctx, deps),
  };
}

/**
 * Plan C16: RULES_DIR mounts the whole rules/semgrep tree, so module 01 also executes the Phase 3-6 T2 rules
 * (ids ending in 't2-*', modules 02/11/19/20/12) and the Java/Go breadth rules. Those belong to other modules and are
 * posted by their own runners, so they are dropped here before posting. The filter lives in this runner, not in the
 * shared semgrepAdapter, because the T2 and breadth runners reuse that adapter and need those very ids.
 */
export function isOtherModuleRule(ruleId: string): boolean {
  const last = ruleId.slice(ruleId.lastIndexOf('.') + 1);
  return last.startsWith('t2-') || breadthRuleOf(ruleId) !== null;
}

/** The runner the registry uses. */
export const appsecRunner: ModuleRunner = createAppSecRunner();

async function runAppSec(ctx: ModuleRunContext, deps: AppSecRunnerDeps): Promise<ModuleRunResult> {
  const cfg = deps.loadConfig();
  const docker = { dockerBin: cfg.DOCKER_BIN };
  const targetDir = await ctx.workspaceDir();

  // 1. Applicability first: no JS/TS/Python files means the rules have nothing to look at.
  //    A truncated walk with zero hits is NOT proof of absence, so it falls through to a real scan.
  const langs = await deps.scanLanguages(targetDir);
  if (langs.total === 0 && !langs.truncated) {
    return {
      outcome: 'not_applicable',
      reasonCode: 'no_supported_source_files',
      reason: 'No JavaScript, TypeScript or Python source files were found, so the code rules have nothing to check.',
      summary: { scanner: 'semgrep', languages: [] },
    };
  }

  // 2. Image and version. A missing image is a setup problem, not a clean result.
  let scannerVersion: string | null;
  try {
    if (!(await deps.imageExists(cfg.SCANNER_IMAGE_SEMGREP, docker))) {
      throw new ModuleError('tool', 'Scanner image not built');
    }
    scannerVersion = await deps.getImageLabel(cfg.SCANNER_IMAGE_SEMGREP, APPSEC_VERSION_LABEL, docker);
  } catch (e) {
    throw mapContainerError(e);
  }

  // 3. Rules. Without rules semgrep would "pass" with zero findings, which must never look clean.
  const rulesDir = resolve(cfg.RULES_DIR);
  if (!(await deps.rulesDirExists(rulesDir))) {
    throw new ModuleError('tool', 'AppSec rules directory not found (set RULES_DIR to the rules/semgrep folder)');
  }

  // 4. Per-run job dir (0700) with a world-writable inner out dir (the container user is 65532).
  const jobDir = await mkdtemp(join(resolve(cfg.AUDIT_TMP_DIR), 'scan01-'));
  try {
    await chmod(jobDir, 0o700);
    const outDir = join(jobDir, 'out');
    await mkdir(outDir, { mode: 0o777 });
    await chmod(outDir, 0o777);

    let run;
    try {
      run = await deps.runContainer({
        image: cfg.SCANNER_IMAGE_SEMGREP,
        name: `audit-scan-01-${randomUUID().slice(0, 12)}`,
        targetDir,
        outDir,
        extraMounts: [{ host: rulesDir, container: '/rules' }], // read-only by buildScannerArgs
        timeoutMs: SCAN_TIMEOUT_MS,
        signal: ctx.signal,
        dockerBin: cfg.DOCKER_BIN,
      });
    } catch (e) {
      throw mapContainerError(e);
    }

    // Semgrep exits 0 when it finds issues unless --error is passed (the Dockerfile does not pass it).
    // Anything else is a failure.
    if (run.exitCode !== 0) {
      if (isDaemonUnreachable(run.stderrTail)) throw new ModuleError('infra', 'Docker daemon is not reachable');
      // Exit code only: stderr may quote scanned code and is not forwarded.
      throw new ModuleError('tool', `Scanner exited with code ${run.exitCode}`);
    }

    // 5. Parse the report. A missing file is an error, never an implicit "no findings".
    let rawReport: string;
    try {
      // NOTE (unverified): on a Linux host the report may be owned by uid 65532 with mode 0600.
      rawReport = await readFile(join(outDir, 'semgrep.json'), 'utf8');
    } catch {
      throw new ModuleError('tool', 'Scanner produced no report');
    }

    let findings: NormalizedFinding[];
    let scanErrorCount = 0;
    try {
      const parsed: unknown = JSON.parse(rawReport);
      // semgrep's "errors" array lists files it could not fully analyse (field name from semgrep's
      // JSON format; treated as optional). Only the count is kept.
      const errs = (parsed as { errors?: unknown })?.errors;
      if (Array.isArray(errs)) scanErrorCount = errs.length;
      findings = deps.adapter.parse(parsed as object, { targetRoot: targetDir }).filter((f) => !isOtherModuleRule(f.ruleId) && f.moduleId === '01'); // CWE-798 findings are module 06 (posted by the secrets runner)
    } catch {
      // The parser error text is not forwarded (it could quote report content).
      throw new ModuleError('tool', 'Scanner report could not be parsed');
    }
    rawReport = '';

    if (ctx.signal.aborted) throw new ModuleError('tool', 'Scan cancelled');

    // 6. Post to the internal API in batches BEFORE returning completed. Idempotent endpoint.
    const version = scannerVersion ?? findings[0]?.scannerVersion ?? 'unknown';
    try {
      for (let i = 0; i < findings.length; i += APPSEC_FINDINGS_BATCH) {
        const body: FindingsIngestRequest = {
          moduleId: '01',
          scanner: 'semgrep',
          scannerVersion: version,
          // `raw` is dropped on purpose (matched source lines, possibly secrets).
          findings: findings.slice(i, i + APPSEC_FINDINGS_BATCH).map((f) => {
            const { raw: _raw, ...rest } = f;
            return { ...rest, moduleId: '01', scannerVersion: version };
          }),
        };
        await ctx.api.postFindings(ctx.auditId, body);
      }
    } catch (e) {
      if (e instanceof ApiError) {
        throw new ModuleError('tool', `Findings were rejected by the API (status ${e.status})`);
      }
      throw new ModuleError('infra', 'Could not deliver findings to the API');
    }

    log('appsec scan finished', {
      auditId: ctx.auditId,
      findingsCount: findings.length,
      durationMs: run.durationMs,
    });

    return {
      outcome: 'completed',
      summary: {
        scanner: 'semgrep',
        scannerVersion: version,
        ruleCount: null, // not cheaply known: semgrep's JSON output does not carry a rule count
        findingsCount: findings.length,
        languages: langs.languages,
        scanErrorCount,
        languageScanTruncated: langs.truncated,
        durationMs: run.durationMs,
      },
    };
  } finally {
    await rm(jobDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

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
