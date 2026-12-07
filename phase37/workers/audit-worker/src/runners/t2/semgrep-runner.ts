import { randomUUID } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { semgrepAdapter } from '@audit/scanners';
import type { FindingsIngestRequest, NormalizedFinding, ScannerAdapter } from '@audit/shared';
import { ApiError } from '../../api-client.js';
import { loadScannerConfig } from '../../config.js';
import { log } from '../../log.js';
import { ModuleError, type ModuleRunner, type ModuleRunContext, type ModuleRunResult } from '../../runner.js';
import {
  ContainerError,
  getImageLabel,
  imageExists,
  isDaemonUnreachable,
  runScannerContainer,
  type RunScannerOpts,
} from '../../sandbox/container.js';
import { collectAiHints } from './ai-assist.js';
import { countByRule, normalizeT2Finding, ruleIdOf, ruleMetaOf } from './evidence.js';
import { decideApplicability, scanT2Coverage, unassessedLanguages, type T2LanguageCoverage } from './language-coverage.js';
import type { T2AiAssist, T2ModuleSpec } from './types.js';

/**
 * Shared engine for the T2 modules (02, 11, 19, 20, 12). One runner per module is built from a T2ModuleSpec.
 *
 * Same sandbox as the AppSec runner (module 01): the semgrep image runs with no network, the workspace read-only at
 * /scan, THIS module's rules read-only at /rules (the image ENTRYPOINT is `--config /rules`, so mounting only the
 * module's own folder keeps modules from running each other's rules), results at /out/semgrep.json. Scanned code is
 * never executed. No finding text is ever logged (counts, ids and durations only).
 *
 * Honesty:
 * - no supported files but other known languages: 'not_assessed' (language_not_supported), never a clean result;
 * - supported files plus other languages: 'completed', and `unassessedLanguages` in the summary lets the API turn a
 *   zero-finding result into "not assessed" for the uncovered part (see apps/api/src/t2/t2-checks.mapper.ts);
 * - missing image / rules / report: ModuleError, never an implicit "no findings".
 * Config: SCANNER_IMAGE_SEMGREP and RULES_DIR are read from the environment like the AppSec runner does.
 */

export const T2_DEFAULT_SEMGREP_IMAGE = 'audit-scanner-semgrep:local';
export const T2_DEFAULT_RULES_DIR = './rules/semgrep';
export const T2_VERSION_LABEL = 'org.audit.scanner.version';
/** Matches FindingsIngestRequest's max of 5000 findings per request. */
export const T2_FINDINGS_BATCH = 5000;
const SCAN_TIMEOUT_MS = 10 * 60 * 1000;

export interface T2Config {
  AUDIT_TMP_DIR: string;
  DOCKER_BIN: string;
  SCANNER_IMAGE_SEMGREP: string;
  RULES_DIR: string;
}

export interface T2RunnerDeps {
  loadConfig: () => T2Config;
  imageExists: (image: string, d: { dockerBin: string }) => Promise<boolean>;
  getImageLabel: (image: string, label: string, d: { dockerBin: string }) => Promise<string | null>;
  runContainer: (o: RunScannerOpts) => Promise<{ exitCode: number; durationMs: number; stderrTail: string }>;
  rulesDirExists: (dir: string) => Promise<boolean>;
  scanCoverage: (root: string) => Promise<T2LanguageCoverage>;
  adapter: ScannerAdapter;
  /** Optional AI helper. Undefined by default; also needs FEATURE_AI_ENABLED=true (see ai-assist.ts). */
  ai?: T2AiAssist;
  env: NodeJS.ProcessEnv;
}

function defaultLoadConfig(): T2Config {
  const base = loadScannerConfig();
  const image = process.env.SCANNER_IMAGE_SEMGREP;
  const rules = process.env.RULES_DIR;
  return {
    AUDIT_TMP_DIR: base.AUDIT_TMP_DIR,
    DOCKER_BIN: base.DOCKER_BIN,
    SCANNER_IMAGE_SEMGREP: image && image.trim() !== '' ? image.trim() : T2_DEFAULT_SEMGREP_IMAGE,
    RULES_DIR: rules && rules.trim() !== '' ? rules.trim() : T2_DEFAULT_RULES_DIR,
  };
}

export const defaultT2Deps: T2RunnerDeps = {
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
  scanCoverage: scanT2Coverage,
  adapter: semgrepAdapter,
  env: process.env,
};

export function createT2Runner(spec: T2ModuleSpec, overrides: Partial<T2RunnerDeps> = {}): ModuleRunner {
  const deps: T2RunnerDeps = { ...defaultT2Deps, ...overrides };
  return { moduleId: spec.moduleId, run: (ctx) => runT2(spec, ctx, deps) };
}

async function runT2(spec: T2ModuleSpec, ctx: ModuleRunContext, deps: T2RunnerDeps): Promise<ModuleRunResult> {
  const cfg = deps.loadConfig();
  const docker = { dockerBin: cfg.DOCKER_BIN };
  const targetDir = await ctx.workspaceDir();

  // 1. Applicability and honest language coverage.
  const cov = await deps.scanCoverage(targetDir);
  const applicability = decideApplicability(cov);
  if (applicability.kind !== 'run') {
    return {
      outcome: applicability.kind,
      reasonCode: applicability.reasonCode,
      reason: applicability.reason,
      summary: { scanner: 'semgrep', module: spec.moduleId, languagesAssessed: [], unassessedLanguages: unassessedLanguages(cov) },
    };
  }

  // 2. Image and version. A missing image is a setup problem, not a clean result.
  let scannerVersion: string | null;
  try {
    if (!(await deps.imageExists(cfg.SCANNER_IMAGE_SEMGREP, docker))) {
      throw new ModuleError('tool', 'Scanner image not built');
    }
    scannerVersion = await deps.getImageLabel(cfg.SCANNER_IMAGE_SEMGREP, T2_VERSION_LABEL, docker);
  } catch (e) {
    throw mapContainerError(e);
  }

  // 3. This module's rules only. Without rules semgrep would "pass" with zero findings.
  const rulesDir = resolve(cfg.RULES_DIR, spec.rulesSubdir);
  if (!(await deps.rulesDirExists(rulesDir))) {
    throw new ModuleError('tool', `Rules directory for module ${spec.moduleId} not found (set RULES_DIR to the rules/semgrep folder)`);
  }

  // 4. Optional static pre-pass (module 12 inventory). It reads names/contents with bounds and never executes anything.
  const pre = spec.prePass ? await spec.prePass(ctx, targetDir) : null;

  // 5. Per-run job dir (0700) with a world-writable inner out dir (the container user is 65532).
  const jobDir = await mkdtemp(join(resolve(cfg.AUDIT_TMP_DIR), `scan${spec.moduleId}-`));
  try {
    await chmod(jobDir, 0o700);
    const outDir = join(jobDir, 'out');
    await mkdir(outDir, { mode: 0o777 });
    await chmod(outDir, 0o777);

    let run;
    try {
      run = await deps.runContainer({
        image: cfg.SCANNER_IMAGE_SEMGREP,
        name: `audit-scan-${spec.moduleId}-${randomUUID().slice(0, 12)}`,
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
    if (run.exitCode !== 0) {
      if (isDaemonUnreachable(run.stderrTail)) throw new ModuleError('infra', 'Docker daemon is not reachable');
      // Exit code only: stderr may quote scanned code.
      throw new ModuleError('tool', `Scanner exited with code ${run.exitCode}`);
    }

    // 6. Parse. A missing report is an error, never an implicit "no findings".
    let rawReport: string;
    try {
      rawReport = await readFile(join(outDir, 'semgrep.json'), 'utf8');
    } catch {
      throw new ModuleError('tool', 'Scanner produced no report');
    }

    let adapted: NormalizedFinding[];
    let scanErrorCount = 0;
    try {
      const parsed: unknown = JSON.parse(rawReport);
      const errs = (parsed as { errors?: unknown })?.errors;
      if (Array.isArray(errs)) scanErrorCount = errs.length;
      adapted = deps.adapter.parse(parsed as object, { targetRoot: targetDir });
    } catch {
      throw new ModuleError('tool', 'Scanner report could not be parsed');
    }
    rawReport = '';

    if (ctx.signal.aborted) throw new ModuleError('tool', 'Scan cancelled');

    // Hypothesis flags are read from the retained raw record BEFORE normalisation drops it.
    const hypothesisRules = new Set<string>();
    for (const f of adapted) if (ruleMetaOf(f).hypothesis) hypothesisRules.add(ruleIdOf(f.ruleId));
    const findings = adapted
      .map((f) => normalizeT2Finding(f, { moduleId: spec.moduleId, keepTestPaths: spec.keepTestPaths }))
      .filter((f): f is NormalizedFinding => f !== null);

    // 7. Post BEFORE returning completed. Idempotent endpoint. Pre-pass findings go as their own scanner batch.
    const version = scannerVersion ?? adapted[0]?.scannerVersion ?? 'unknown';
    try {
      if (pre && pre.findings.length > 0) {
        await ctx.api.postFindings(ctx.auditId, {
          moduleId: spec.moduleId,
          scanner: pre.scanner,
          scannerVersion: pre.scannerVersion,
          findings: pre.findings.map((f) => ({ ...f, moduleId: spec.moduleId, scannerVersion: pre.scannerVersion })),
        });
      }
      for (let i = 0; i < findings.length; i += T2_FINDINGS_BATCH) {
        const body: FindingsIngestRequest = {
          moduleId: spec.moduleId,
          scanner: 'semgrep',
          scannerVersion: version,
          findings: findings.slice(i, i + T2_FINDINGS_BATCH).map((f) => ({ ...f, moduleId: spec.moduleId, scannerVersion: version })),
        };
        await ctx.api.postFindings(ctx.auditId, body);
      }
    } catch (e) {
      if (e instanceof ApiError) throw new ModuleError('tool', `Findings were rejected by the API (status ${e.status})`);
      throw new ModuleError('infra', 'Could not deliver findings to the API');
    }

    // 8. Optional AI explanations. Runs AFTER findings are stored; cannot change them; failure is invisible.
    const allFindings = [...(pre?.findings ?? []), ...findings];
    const aiAssist = await collectAiHints(
      spec.moduleId,
      deps.ai,
      allFindings,
      ctx.signal,
      (ruleId) => hypothesisRules.has(ruleId),
      deps.env,
    );

    log('t2 scan finished', {
      module: spec.moduleId,
      auditId: ctx.auditId,
      findingsCount: allFindings.length,
      durationMs: run.durationMs,
    });

    return {
      outcome: 'completed',
      summary: {
        scanner: 'semgrep',
        scannerVersion: version,
        module: spec.moduleId,
        ruleCount: null, // semgrep's JSON output does not carry a rule count
        findingsCount: allFindings.length,
        hypothesisCount: allFindings.filter((f) => hypothesisRules.has(f.ruleId)).length,
        ruleHits: countByRule(allFindings),
        languagesAssessed: Object.keys(cov.supported).sort(),
        unassessedLanguages: unassessedLanguages(cov),
        languageScanTruncated: cov.truncated,
        scanErrorCount,
        durationMs: run.durationMs,
        aiAssist,
        ...(pre?.summary ?? {}),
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
