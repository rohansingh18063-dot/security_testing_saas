import type { FindingsIngestRequest, NormalizedFinding, QualityIngestRequest, ScannerAdapter, Severity } from '@audit/shared';
import { ApiError } from '../api-client.js';
import type { Phase2ApiMethods } from '../api-client.phase2.js';
import { log } from '../log.js';
import { ModuleError, type ModuleRunner, type ModuleRunContext, type ModuleRunResult } from '../runner.js';
import { scanLanguages, type LanguageScan } from './appsec/language-scan.js';
import { parseQualityMetrics, qualityAdapter } from './quality/adapters.js';
import { sanitizeMetrics } from './quality/sanitize.js';
import {
  applicabilityResult,
  defaultSharedRunDeps,
  obtainQualityReports,
  type QualityReports,
} from './quality/shared-run.js';
import type { QualityParts } from './quality/types.js';

/**
 * Code quality module (09): circular dependencies, very large files, very complex functions and
 * simple metrics, from the quality scanner image (static analysis only: dependency-cruiser and madge
 * parse imports, the own metrics script counts lines and branches; project code is never executed,
 * no network).
 *
 * Honest scope: these are maintainability signals, never bug claims. Findings are low/info severity
 * and confidence 'likely' at most; this runner clamps whatever the adapter returns to that ceiling.
 * Python-only projects are 'not_assessed' (the scanner reads JS/TS imports only).
 *
 * Container sharing: module 10 reads the same container run (see quality/shared-run.ts).
 *
 * Privacy: no finding field, path or identifier is ever logged (counts, ids and durations only).
 */

/** Matches FindingsIngestRequest's max of 5000 findings per request. */
export const QUALITY_FINDINGS_BATCH = 5000;
/** Name sent as `scanner` with the metrics request. */
export const QUALITY_SCANNER_NAME = 'audit-quality';

const SEVERITY_RANK: Record<Severity, number> = { info: 0, low: 1, medium: 2, high: 3, critical: 4 };

export interface QualityRunnerDeps {
  scanLanguages: (root: string) => Promise<LanguageScan>;
  /** Runs (or reuses) the shared container run. */
  obtain: (ctx: ModuleRunContext, targetDir: string) => Promise<QualityReports>;
  adapter: ScannerAdapter;
  parseMetrics: (raw: string | object) => QualityParts;
}

const defaultDeps: QualityRunnerDeps = {
  scanLanguages,
  obtain: (ctx, targetDir) => obtainQualityReports(ctx, targetDir, '09', defaultSharedRunDeps),
  adapter: qualityAdapter,
  parseMetrics: parseQualityMetrics,
};

export function createQualityRunner(overrides: Partial<QualityRunnerDeps> = {}): ModuleRunner {
  const deps = { ...defaultDeps, ...overrides };
  return {
    moduleId: '09',
    run: (ctx) => runQuality(ctx, deps),
  };
}

/** The runner the registry uses. */
export const qualityRunner: ModuleRunner = createQualityRunner();

/**
 * Ceiling for module 09: nothing above 'low', nothing claimed as 'confirmed'. The adapter is expected
 * to respect this already; clamping here keeps a parser bug from presenting a style signal as a defect.
 */
export function clampQualityFinding(f: NormalizedFinding, version: string): NormalizedFinding {
  const { raw: _raw, ...rest } = f; // raw scanner records are never posted
  const severity: Severity = SEVERITY_RANK[f.severity] > SEVERITY_RANK.low ? 'low' : f.severity;
  const confidence = f.confidence === 'confirmed' ? 'likely' : f.confidence;
  return { ...rest, moduleId: '09', severity, confidence, scannerVersion: version };
}

async function runQuality(ctx: ModuleRunContext, deps: QualityRunnerDeps): Promise<ModuleRunResult> {
  const targetDir = await ctx.workspaceDir();

  // 1. Applicability first.
  const langs = await deps.scanLanguages(targetDir);
  const skip = applicabilityResult(langs);
  if (skip) return { ...skip, summary: { scanner: QUALITY_SCANNER_NAME, languages: [] } };

  // 2. One container run shared with module 10 (falls back to running it ourselves).
  const reports = await deps.obtain(ctx, targetDir);
  if (reports.quality === null) throw new ModuleError('tool', 'Scanner produced no report');

  // 3. Parse. The parser error text is never forwarded (it could quote report content).
  let findings: NormalizedFinding[];
  let parts: QualityParts;
  const version = reports.scannerVersion ?? 'unknown';
  try {
    findings = deps.adapter.parse(reports.quality, { targetRoot: targetDir }).map((f) => clampQualityFinding(f, version));
    parts = sanitizeMetrics(deps.parseMetrics(reports.quality));
  } catch {
    throw new ModuleError('tool', 'Scanner report could not be parsed');
  }

  if (ctx.signal.aborted) throw new ModuleError('tool', 'Scan cancelled');

  // 4. Post BEFORE returning completed. Findings first, then the metrics. Both endpoints are idempotent.
  const api = ctx.api as ModuleRunContext['api'] & Phase2ApiMethods;
  try {
    for (let i = 0; i < findings.length; i += QUALITY_FINDINGS_BATCH) {
      const body: FindingsIngestRequest = {
        moduleId: '09',
        scanner: deps.adapter.name,
        scannerVersion: version,
        findings: findings.slice(i, i + QUALITY_FINDINGS_BATCH),
      };
      await api.postFindings(ctx.auditId, body);
    }
    const metricsBody: QualityIngestRequest = {
      moduleId: '09',
      scanner: QUALITY_SCANNER_NAME,
      scannerVersion: version,
      metrics: parts.metrics,
      truncated: parts.truncated,
    };
    await api.postQuality(ctx.auditId, metricsBody);
  } catch (e) {
    if (e instanceof ApiError) {
      // 400 / 403 / 409: retrying cannot help.
      throw new ModuleError('tool', `Results were rejected by the API (status ${e.status})`);
    }
    throw new ModuleError('infra', 'Could not deliver results to the API');
  }

  const m = parts.metrics;
  log('quality scan finished', {
    auditId: ctx.auditId,
    findingsCount: findings.length,
    filesAnalysed: m.filesAnalysed,
    fromCache: reports.fromCache,
    durationMs: reports.durationMs,
  });

  return {
    outcome: 'completed',
    summary: {
      scanner: QUALITY_SCANNER_NAME,
      scannerVersion: version,
      findingsCount: findings.length,
      filesAnalysed: m.filesAnalysed,
      largeFilesCount: m.largeFiles.length,
      complexFunctionsCount: m.complexFunctions.length,
      circularDependenciesCount: m.circularDependencies.length,
      orphanModulesCount: m.orphanModules.length,
      truncated: parts.truncated,
      languages: langs.languages,
      durationMs: reports.durationMs,
    },
  };
}
