import { randomUUID } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { FindingsIngestRequest, NormalizedFinding, Severity } from '@audit/shared';
import { ApiError } from '../../api-client.js';
import { log } from '../../log.js';
import { ModuleError, type ModuleRunner, type ModuleRunContext, type ModuleRunResult } from '../../runner.js';
import { ContainerError, isDaemonUnreachable } from '../../sandbox/container.js';
import { countByRule, isTestPath, maskSnippet, ruleIdOf, ruleMetaOf } from '../t2/evidence.js';
import { defaultT2Deps, T2_FINDINGS_BATCH, T2_VERSION_LABEL, type T2RunnerDeps } from '../t2/semgrep-runner.js';
import { breadthEvidenceUnsafe, breadthRuleOf, type BreadthModuleId } from './breadth-rules.js';
import { breadthApplicability, scanBreadth, type BreadthApplicability, type BreadthScan } from './language-detect.js';

/**
 * Phase 6b/3d bridge: the poster for the Java/Go "breadth" findings of modules 02, 11 and 19 (integration plan C17).
 *
 * Without this, nobody posts rules/semgrep/breadth findings: the 3d runners mount only their own folders and the AppSec
 * runner (01) must drop breadth rule ids. `withBreadth(baseRunner, moduleId)` wraps a 3d runner:
 *   1. runs the base runner unchanged (JavaScript/TypeScript/Python, rules t2-*);
 *   2. if the project has Java or Go source (breadthApplicability), runs the breadth pack in the same sandbox as every
 *      other scan (no network, workspace read-only, rules read-only at /rules) and posts ONLY this module's bucket
 *      (the module is decided by breadth-rules.ts, never by the scanned code);
 *   3. merges the outcome honestly: a Java/Go-only project is 'completed' for the languages that were really scanned,
 *      a failed breadth pass throws (never an implicit "no findings"); a project with no Java/Go keeps the base result.
 * Each of 02/11/19 runs the whole breadth pack and keeps its own bucket: 3 cheap passes instead of cross-module state.
 * No new queue, token scope or runner id. Written, not run.
 */

const SCAN_TIMEOUT_MS = 10 * 60 * 1000;
const BREADTH_SUBDIR = 'breadth';
const JAVA_TEST_RE = /(^|\/)src\/(test|it)\//;
const GO_TEST_RE = /_test\.go$/;

export interface BreadthRunnerDeps extends T2RunnerDeps {
  scanBreadth: (root: string) => Promise<BreadthScan>;
}

export const defaultBreadthDeps: BreadthRunnerDeps = { ...defaultT2Deps, scanBreadth: (root) => scanBreadth(root) };

/** Pure: adapter findings -> findings for ONE module. Drops other modules' rules, unknown rules and test paths. */
export function normalizeBreadthFindings(adapted: NormalizedFinding[], moduleId: BreadthModuleId): NormalizedFinding[] {
  const out: NormalizedFinding[] = [];
  for (const f of adapted) {
    const rule = breadthRuleOf(f.ruleId);
    if (!rule || rule.moduleId !== moduleId) continue; // module 01 rules, t2-* rules, other modules' breadth rules
    const file = f.file?.trim() ? f.file : undefined;
    if (file && (isTestPath(file) || JAVA_TEST_RE.test(file) || GO_TEST_RE.test(file))) continue;
    const meta = ruleMetaOf(f);
    const severity: Severity = meta.hypothesis && f.severity !== 'info' && f.severity !== 'low' ? 'low' : f.severity;
    const n: NormalizedFinding = {
      scanner: f.scanner,
      scannerVersion: f.scannerVersion,
      ruleId: ruleIdOf(f.ruleId),
      moduleId,
      title: (meta.title ?? f.title).slice(0, 200),
      severity,
      // A static rule match is never 'confirmed'.
      confidence: meta.hypothesis ? 'potential' : f.confidence === 'confirmed' ? 'likely' : f.confidence,
    };
    if (f.description) n.description = f.description.slice(0, 1000);
    if (file) n.file = file.slice(0, 1000);
    if (typeof f.line === 'number') n.line = f.line;
    if (typeof f.endLine === 'number') n.endLine = f.endLine;
    if (f.cwe && f.cwe.length > 0) n.cwe = f.cwe;
    // Credential-bearing rules (and unknown ids) never store a source line.
    if (!breadthEvidenceUnsafe(f.ruleId) && f.evidence?.snippet) n.evidence = { snippet: maskSnippet(f.evidence.snippet), masked: true };
    out.push(n);
  }
  return out;
}

export function withBreadth(base: ModuleRunner, moduleId: BreadthModuleId, overrides: Partial<BreadthRunnerDeps> = {}): ModuleRunner {
  const deps: BreadthRunnerDeps = { ...defaultBreadthDeps, ...overrides };
  return {
    moduleId: base.moduleId,
    run: async (ctx) => {
      const baseResult = await base.run(ctx);
      const dir = await ctx.workspaceDir();
      const scan = await deps.scanBreadth(dir);
      const app = breadthApplicability(scan);
      if (!app.applicable) return baseResult;
      const breadth = await runBreadthPass(moduleId, ctx, deps, dir, app);
      return mergeResults(baseResult, breadth);
    },
  };
}

interface BreadthPassOutcome {
  languages: string[];
  findingsCount: number;
  ruleHits: Record<string, number>;
  scannerVersion: string;
  scanErrorCount: number;
}

async function runBreadthPass(
  moduleId: BreadthModuleId,
  ctx: ModuleRunContext,
  deps: BreadthRunnerDeps,
  targetDir: string,
  app: Extract<BreadthApplicability, { applicable: true }>,
): Promise<BreadthPassOutcome> {
  const cfg = deps.loadConfig();
  const docker = { dockerBin: cfg.DOCKER_BIN };
  let scannerVersion: string | null;
  try {
    if (!(await deps.imageExists(cfg.SCANNER_IMAGE_SEMGREP, docker))) throw new ModuleError('tool', 'Scanner image not built');
    scannerVersion = await deps.getImageLabel(cfg.SCANNER_IMAGE_SEMGREP, T2_VERSION_LABEL, docker);
  } catch (e) {
    throw mapError(e);
  }
  const rulesDir = resolve(cfg.RULES_DIR, BREADTH_SUBDIR);
  if (!(await deps.rulesDirExists(rulesDir))) {
    throw new ModuleError('tool', `Breadth rules directory not found for module ${moduleId} (set RULES_DIR to the rules/semgrep folder)`);
  }

  const jobDir = await mkdtemp(join(resolve(cfg.AUDIT_TMP_DIR), `breadth${moduleId}-`));
  try {
    await chmod(jobDir, 0o700);
    const outDir = join(jobDir, 'out');
    await mkdir(outDir, { mode: 0o777 });
    await chmod(outDir, 0o777);

    let run;
    try {
      run = await deps.runContainer({
        image: cfg.SCANNER_IMAGE_SEMGREP,
        name: `audit-breadth-${moduleId}-${randomUUID().slice(0, 12)}`,
        targetDir,
        outDir,
        extraMounts: [{ host: rulesDir, container: '/rules' }], // read-only by buildScannerArgs
        timeoutMs: SCAN_TIMEOUT_MS,
        signal: ctx.signal,
        dockerBin: cfg.DOCKER_BIN,
      });
    } catch (e) {
      throw mapError(e);
    }
    if (run.exitCode !== 0) {
      if (isDaemonUnreachable(run.stderrTail)) throw new ModuleError('infra', 'Docker daemon is not reachable');
      throw new ModuleError('tool', `Breadth scanner exited with code ${run.exitCode}`); // exit code only: stderr may quote code
    }

    let raw: string;
    try {
      raw = await readFile(join(outDir, 'semgrep.json'), 'utf8');
    } catch {
      throw new ModuleError('tool', 'Breadth scanner produced no report');
    }
    let adapted: NormalizedFinding[];
    let scanErrorCount = 0;
    try {
      const parsed: unknown = JSON.parse(raw);
      const errs = (parsed as { errors?: unknown })?.errors;
      if (Array.isArray(errs)) scanErrorCount = errs.length;
      adapted = deps.adapter.parse(parsed as object, { targetRoot: targetDir });
    } catch {
      throw new ModuleError('tool', 'Breadth scanner report could not be parsed');
    }
    raw = '';
    if (ctx.signal.aborted) throw new ModuleError('tool', 'Scan cancelled');

    const findings = normalizeBreadthFindings(adapted, moduleId);
    const version = scannerVersion ?? adapted[0]?.scannerVersion ?? 'unknown';
    try {
      for (let i = 0; i < findings.length; i += T2_FINDINGS_BATCH) {
        const body: FindingsIngestRequest = {
          moduleId,
          scanner: 'semgrep',
          scannerVersion: version,
          findings: findings.slice(i, i + T2_FINDINGS_BATCH).map((f) => ({ ...f, moduleId, scannerVersion: version })),
        };
        await ctx.api.postFindings(ctx.auditId, body);
      }
    } catch (e) {
      if (e instanceof ApiError) throw new ModuleError('tool', `Findings were rejected by the API (status ${e.status})`);
      throw new ModuleError('infra', 'Could not deliver findings to the API');
    }
    log('breadth scan finished', { module: moduleId, auditId: ctx.auditId, findingsCount: findings.length, durationMs: run.durationMs });
    return { languages: app.languages, findingsCount: findings.length, ruleHits: countByRule(findings), scannerVersion: version, scanErrorCount };
  } finally {
    await rm(jobDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Pure. A base 'not_assessed'/'not_applicable' (no JS/TS/Python) becomes 'completed' only because the breadth pack really ran. */
export function mergeResults(base: ModuleRunResult, breadth: BreadthPassOutcome): ModuleRunResult {
  const bs = (base.summary ?? {}) as Record<string, unknown>;
  const assessed = new Set<string>([...((bs.languagesAssessed as string[] | undefined) ?? []), ...breadth.languages]);
  const unassessed = ((bs.unassessedLanguages as string[] | undefined) ?? []).filter((l) => !breadth.languages.includes(l.toLowerCase()));
  const baseFindings = typeof bs.findingsCount === 'number' ? bs.findingsCount : 0;
  return {
    outcome: 'completed',
    summary: {
      ...bs,
      findingsCount: baseFindings + breadth.findingsCount,
      languagesAssessed: [...assessed].sort(),
      unassessedLanguages: unassessed,
      breadth: {
        languages: breadth.languages,
        findingsCount: breadth.findingsCount,
        ruleHits: breadth.ruleHits,
        scannerVersion: breadth.scannerVersion,
        scanErrorCount: breadth.scanErrorCount,
      },
    },
  };
}

function mapError(e: unknown): ModuleError {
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

/** What the integrator registers instead of the bare 3d runners (see integration/6b-pdf-breadth.md section 8.2). */
export const withBreadthFor = {
  '02': (base: ModuleRunner) => withBreadth(base, '02'),
  '11': (base: ModuleRunner) => withBreadth(base, '11'),
  '19': (base: ModuleRunner) => withBreadth(base, '19'),
};
