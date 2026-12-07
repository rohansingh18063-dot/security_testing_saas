import { randomUUID } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import * as scanners from '@audit/scanners';
import type { FindingsIngestRequest, NormalizedFinding, ScannerAdapter } from '@audit/shared';
import { ApiError } from '../api-client.js';
import { loadScannerConfig, type ScannerConfig } from '../config.js';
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
import { findInfraFiles, NO_INFRA_FILES_REASON, type InfraKind, type InfraScan } from './infra/infra-files.js';

/**
 * Infrastructure module (13): Trivy in 'config' mode (misconfiguration scan of Dockerfile, Compose,
 * Terraform, Kubernetes and CI files).
 *
 * Sandbox: no network, workspace read-only at /scan, report in /out. Scanned files are parsed, never executed.
 * Privacy: this runner never logs finding fields (counts, ids and durations only). `raw` and `evidence`
 * are dropped before posting because a misconfiguration code excerpt may quote a credential from the file.
 *
 * Unverified assumptions (written in parallel with workstream d1, see docs/integration/d2-worker-infra.md):
 *  - the trivy image's scan.sh switches to config mode when its first argument is 'config';
 *  - config mode writes /out/trivy-config.json;
 *  - the adapter is exported from @audit/scanners as `trivyConfigAdapter` (or registered as 'trivy-config').
 */

export const INFRA_VERSION_LABEL = 'org.audit.scanner.version';
export const INFRA_FINDINGS_BATCH = 5000;
/**
 * File kinds the engine (trivy config 0.58.1) does not evaluate: measured recall 0 on the Compose and GitHub Actions
 * fixtures (docs/accuracy/infra-baseline.md). They are reported as 'not assessed', never as scanned or clean.
 */
export const INFRA_UNASSESSED_KINDS: readonly InfraKind[] = ['compose', 'ci'];
export const INFRA_UNASSESSED_REASON_CODE = 'engine_unsupported_kinds';
export const INFRA_UNASSESSED_LIMITATION = 'this engine does not evaluate Compose or Actions files';
export const INFRA_REPORT_FILE = 'trivy-config.json';
const MAX_REPORT_BYTES = 256 * 1024 * 1024;
const SCAN_TIMEOUT_MS = 10 * 60 * 1000;

export interface InfraRunnerDeps {
  loadConfig: () => ScannerConfig;
  imageExists: (image: string, d: { dockerBin: string }) => Promise<boolean>;
  getImageLabel: (image: string, label: string, d: { dockerBin: string }) => Promise<string | null>;
  runContainer: (o: RunScannerOpts) => Promise<{ exitCode: number; durationMs: number; stderrTail: string }>;
  findInfraFiles: (root: string) => Promise<InfraScan>;
  /** Resolved lazily so a missing d1 export fails this module with a clear error instead of breaking the worker at import. */
  getAdapter: () => ScannerAdapter | undefined;
}

function resolveAdapter(): ScannerAdapter | undefined {
  // Namespace access: a named import of a not-yet-existing export would fail to compile.
  const ns = scanners as unknown as { trivyConfigAdapter?: ScannerAdapter; getAdapter?: (n: string) => ScannerAdapter | undefined };
  return ns.trivyConfigAdapter ?? ns.getAdapter?.('trivy-config');
}

const defaultDeps: InfraRunnerDeps = {
  loadConfig: () => loadScannerConfig(),
  imageExists,
  getImageLabel,
  runContainer: runScannerContainer,
  findInfraFiles: (root) => findInfraFiles(root),
  getAdapter: resolveAdapter,
};

export function createInfraRunner(overrides: Partial<InfraRunnerDeps> = {}): ModuleRunner {
  const deps = { ...defaultDeps, ...overrides };
  return {
    moduleId: '13',
    run: (ctx) => runInfra(ctx, deps),
  };
}

/** The runner the registry uses. */
export const infraRunner: ModuleRunner = createInfraRunner();

async function runInfra(ctx: ModuleRunContext, deps: InfraRunnerDeps): Promise<ModuleRunResult> {
  const cfg = deps.loadConfig();
  const docker = { dockerBin: cfg.DOCKER_BIN };
  const targetDir = await ctx.workspaceDir();

  // 1. Applicability first. A truncated walk with zero hits is NOT proof of absence, so it falls through to a real scan.
  const files = await deps.findInfraFiles(targetDir);
  if (files.total === 0 && !files.truncated) {
    return {
      outcome: 'not_applicable',
      reasonCode: 'no_infra_files',
      reason: NO_INFRA_FILES_REASON,
      summary: { scanner: 'trivy', mode: 'config', kinds: [] },
    };
  }

  // Kinds the engine cannot evaluate are never counted as scanned. A truncated walk is a lower bound, so the
  // "nothing assessable" shortcut only applies to a complete walk.
  const notAssessedKinds = files.kinds.filter((k) => INFRA_UNASSESSED_KINDS.includes(k));
  const assessedKinds = files.kinds.filter((k) => !INFRA_UNASSESSED_KINDS.includes(k));
  const pick = (want: InfraKind[]) => Object.fromEntries(want.map((k) => [k, files.counts[k] ?? 0]));
  const scopeSummary = {
    kinds: assessedKinds,
    fileCounts: pick(assessedKinds),
    notAssessedKinds,
    notAssessedFileCounts: pick(notAssessedKinds),
    limitations: notAssessedKinds.length > 0 ? [INFRA_UNASSESSED_LIMITATION] : [],
    fileScanTruncated: files.truncated,
  };
  const unassessedReason = `Not assessed: ${notAssessedKinds.map((k) => (k === 'ci' ? 'GitHub Actions' : 'Docker Compose')).join(' and ')} files (${INFRA_UNASSESSED_LIMITATION}).`;
  if (assessedKinds.length === 0 && notAssessedKinds.length > 0 && !files.truncated) {
    return {
      outcome: 'not_assessed',
      reasonCode: INFRA_UNASSESSED_REASON_CODE,
      reason: unassessedReason,
      summary: { scanner: 'trivy', mode: 'config', findingsCount: 0, ...scopeSummary },
    };
  }

  // 2. Adapter, image and version. Missing pieces are setup problems, never a clean result.
  const adapter = deps.getAdapter();
  if (!adapter) throw new ModuleError('tool', 'Infrastructure scanner adapter is not installed');

  let scannerVersion: string | null;
  try {
    if (!(await deps.imageExists(cfg.SCANNER_IMAGE_TRIVY, docker))) {
      throw new ModuleError('tool', 'Scanner image not built');
    }
    scannerVersion = await deps.getImageLabel(cfg.SCANNER_IMAGE_TRIVY, INFRA_VERSION_LABEL, docker);
  } catch (e) {
    throw mapContainerError(e);
  }

  // 3. Per-run job dir (0700) with a world-writable inner out dir (the container user is 65532).
  const jobDir = await mkdtemp(join(resolve(cfg.AUDIT_TMP_DIR), 'scan13-'));
  try {
    await chmod(jobDir, 0o700);
    const outDir = join(jobDir, 'out');
    await mkdir(outDir, { mode: 0o777 });
    await chmod(outDir, 0o777);

    let run;
    try {
      run = await deps.runContainer({
        image: cfg.SCANNER_IMAGE_TRIVY,
        name: `audit-scan-13-${randomUUID().slice(0, 12)}`,
        targetDir,
        outDir,
        command: ['config'], // config mode: no vulnerability DB mount
        tmpfsSize: '512m', // trivy may unpack its checks bundle into /tmp (unverified)
        timeoutMs: SCAN_TIMEOUT_MS,
        signal: ctx.signal,
        dockerBin: cfg.DOCKER_BIN,
      });
    } catch (e) {
      throw mapContainerError(e);
    }
    if (run.exitCode !== 0) {
      if (isDaemonUnreachable(run.stderrTail)) throw new ModuleError('infra', 'Docker daemon is not reachable');
      // Exit code only: stderr may quote scanned files and is not forwarded.
      throw new ModuleError('tool', `Scanner exited with code ${run.exitCode}`);
    }

    // 4. Parse the report. A missing report is an error, never an implicit "no findings".
    let parsed: unknown;
    try {
      // NOTE (unverified): on Linux the file may be unreadable by the worker (owner 65532); that fails safe here.
      const reportPath = join(outDir, INFRA_REPORT_FILE);
      if ((await stat(reportPath)).size > MAX_REPORT_BYTES) throw new Error('too large');
      parsed = JSON.parse(await readFile(reportPath, 'utf8'));
    } catch {
      throw new ModuleError('tool', 'Scanner produced no readable report');
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new ModuleError('tool', 'Scanner report could not be parsed');
    }

    let findings: NormalizedFinding[];
    try {
      findings = adapter.parse(parsed, { targetRoot: '/scan' });
    } catch {
      throw new ModuleError('tool', 'Scanner report could not be parsed');
    }
    parsed = null;

    if (ctx.signal.aborted) throw new ModuleError('tool', 'Scan cancelled');

    // 5. Post BEFORE returning completed. The endpoint is idempotent.
    const version = scannerVersion ?? findings[0]?.scannerVersion ?? 'unknown';
    try {
      for (let i = 0; i < findings.length; i += INFRA_FINDINGS_BATCH) {
        const body: FindingsIngestRequest = {
          moduleId: '13',
          scanner: 'trivy',
          scannerVersion: version,
          findings: findings.slice(i, i + INFRA_FINDINGS_BATCH).map((f) => {
            const { raw, evidence, ...rest } = f;
            void raw;
            void evidence;
            return { ...rest, moduleId: '13', scannerVersion: version };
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

    log('infra scan finished', { auditId: ctx.auditId, findingsCount: findings.length, durationMs: run.durationMs });

    const summary = {
      scanner: 'trivy',
      mode: 'config',
      scannerVersion: version,
      findingsCount: findings.length,
      ...scopeSummary,
      durationMs: run.durationMs,
    };
    if (notAssessedKinds.length > 0) {
      // Findings for the assessed kinds are kept; the module as a whole is not claimed as fully assessed.
      return { outcome: 'not_assessed', reasonCode: INFRA_UNASSESSED_REASON_CODE, reason: unassessedReason, summary };
    }
    return { outcome: 'completed', summary };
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
