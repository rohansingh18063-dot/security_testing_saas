import { randomUUID } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { S3Client } from '@aws-sdk/client-s3';
import { ecosystemsFromResults, parseInventory, parseLicenses, trivyAdapter } from '@audit/scanners';
import {
  dbFreshness,
  type DependencyIngestRequest,
  type FindingsIngestRequest,
  type NormalizedFinding,
  type ScannerAdapter,
} from '@audit/shared';
import { ApiError } from '../api-client.js';
import { loadConfig, loadScannerConfig, type ScannerConfig } from '../config.js';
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
import { readDbInfo, type TrivyDbInfo } from './dependencies/db-info.js';
import { findManifests, type ManifestScan } from './dependencies/manifests.js';
import { sbomObjectKey, SbomError, uploadSbom, validateSbomFile, type ValidatedSbom } from './dependencies/sbom.js';

/**
 * Dependencies and SBOM module (05), powered by Trivy.
 *
 * Honest scope: Trivy resolves exact versions only from lockfiles. An ecosystem whose manifest has
 * no lockfile is reported assessed:false (reason 'no_lockfile') and the module outcome becomes
 * 'not_assessed', even though findings for the assessed ecosystems are still stored and shown.
 * A missing vulnerability DB is an error, never a clean result.
 *
 * The scan container has no network and reads the workspace read-only. This runner never logs
 * package names, versions or findings: counts, ids and durations only.
 */

export const TRIVY_VERSION_LABEL = 'org.audit.scanner.version';
/** Findings per request (the API's shared limit is higher; smaller bodies keep each request fast). */
export const DEP_FINDINGS_BATCH = 2000;
/** DependencyIngestRequestSchema caps packages at 20000. */
export const MAX_PACKAGES = 20_000;
/** Safety cap on the JSON report we read back from the sandbox. */
const MAX_REPORT_BYTES = 256 * 1024 * 1024;
const SCAN_TIMEOUT_MS = 10 * 60 * 1000;
const DB_MISSING_TEXT = 'Vulnerability database not downloaded. Run scripts/trivy-update-db';

interface InventoryItem {
  ecosystem: string;
  name: string;
  version: string;
  relationship: 'direct' | 'indirect' | 'unknown';
  licenses: string[];
  file: string;
}

export interface DependenciesRunnerDeps {
  loadConfig: () => ScannerConfig;
  imageExists: (image: string, d: { dockerBin: string }) => Promise<boolean>;
  getImageLabel: (image: string, label: string, d: { dockerBin: string }) => Promise<string | null>;
  runContainer: (o: RunScannerOpts) => Promise<{ exitCode: number; durationMs: number; stderrTail: string }>;
  adapter: ScannerAdapter;
  findManifests: (root: string) => Promise<ManifestScan>;
  readDbInfo: (cacheDir: string) => Promise<TrivyDbInfo>;
  parseInventory: (raw: string | object) => InventoryItem[];
  /** Unverified shape: either the inventory with licenses merged in, or a list of { name, licenses } (see mergeLicenses). */
  parseLicenses: (raw: string | object) => unknown;
  ecosystemsFromResults: (raw: string | object) => { name: string; files: string[] }[];
  validateSbom: (path: string) => Promise<ValidatedSbom>;
  /** Uploads the SBOM to the reports bucket. Must finish before the API registration. */
  uploadSbom: (o: { bucket: string; key: string; filePath: string; sizeBytes: number }) => Promise<void>;
  now: () => Date;
}

/** The worker holds the S3 credentials; the client is created per upload (one per audit, so the cost is negligible). */
async function defaultUpload(o: { bucket: string; key: string; filePath: string; sizeBytes: number }): Promise<void> {
  const cfg = loadConfig();
  const s3 = new S3Client({
    endpoint: cfg.S3_ENDPOINT,
    region: cfg.S3_REGION,
    forcePathStyle: true, // required for MinIO
    credentials: { accessKeyId: cfg.S3_ACCESS_KEY, secretAccessKey: cfg.S3_SECRET_KEY },
  });
  try {
    await uploadSbom({ s3, ...o });
  } finally {
    s3.destroy();
  }
}

const defaultDeps: DependenciesRunnerDeps = {
  loadConfig: () => loadScannerConfig(),
  imageExists,
  getImageLabel,
  runContainer: runScannerContainer,
  adapter: trivyAdapter,
  findManifests: (root) => findManifests(root),
  readDbInfo,
  parseInventory,
  parseLicenses,
  ecosystemsFromResults,
  validateSbom: validateSbomFile,
  uploadSbom: defaultUpload,
  now: () => new Date(),
};

export function createDependenciesRunner(overrides: Partial<DependenciesRunnerDeps> = {}): ModuleRunner {
  const deps = { ...defaultDeps, ...overrides };
  return {
    moduleId: '05',
    run: (ctx) => runDependencies(ctx, deps),
  };
}

async function runDependencies(ctx: ModuleRunContext, deps: DependenciesRunnerDeps): Promise<ModuleRunResult> {
  const cfg = deps.loadConfig();
  const docker = { dockerBin: cfg.DOCKER_BIN };
  const targetDir = await ctx.workspaceDir();

  // 1. Is there anything to assess? No manifest at all means the module does not apply.
  const manifests = await deps.findManifests(targetDir);
  // A truncated walk with zero hits is NOT proof of absence, so it falls through to a real scan.
  if (manifests.ecosystems.length === 0 && !manifests.truncated) {
    return { outcome: 'not_applicable', reasonCode: 'stack_not_applicable', reason: 'No dependency manifests found' };
  }

  // 2. The vulnerability DB must exist (downloaded by the separate network-enabled step).
  const cacheDir = resolve(cfg.TRIVY_CACHE_DIR);
  const db = await deps.readDbInfo(cacheDir);
  if (!db.present) throw new ModuleError('tool', DB_MISSING_TEXT);

  // 3. Image and version. A missing image is a setup problem, not a clean result.
  let scannerVersion: string | null;
  try {
    if (!(await deps.imageExists(cfg.SCANNER_IMAGE_TRIVY, docker))) {
      throw new ModuleError('tool', 'Scanner image not built');
    }
    scannerVersion = await deps.getImageLabel(cfg.SCANNER_IMAGE_TRIVY, TRIVY_VERSION_LABEL, docker);
  } catch (e) {
    throw mapContainerError(e);
  }

  // 4. Per-run job dir (0700) with a world-writable (0777) inner output dir for the container user 65532.
  const jobDir = await mkdtemp(join(resolve(cfg.AUDIT_TMP_DIR), 'scan05-'));
  try {
    await chmod(jobDir, 0o700);
    const outDir = join(jobDir, 'out');
    await mkdir(outDir, { mode: 0o777 });
    await chmod(outDir, 0o777);

    // 5. Run Trivy in the sandbox: no network, workspace read-only, DB cache mounted read-only at /db-ro
    //    (scan.sh copies it into the tmpfs because Trivy needs a writable cache; hence the larger tmpfs).
    let run;
    try {
      run = await deps.runContainer({
        image: cfg.SCANNER_IMAGE_TRIVY,
        name: `audit-scan-05-${randomUUID().slice(0, 12)}`,
        targetDir,
        outDir,
        // DB read-only at /db-ro: from the docker volume when configured (faster), else the host cache dir.
        ...(cfg.TRIVY_DB_VOLUME
          ? { volumeMounts: [{ volume: cfg.TRIVY_DB_VOLUME, container: '/db-ro' }] }
          : { extraMounts: [{ host: cacheDir, container: '/db-ro' }] }),
        // Scratch volume at /work: scan.sh puts its private writable DB copy there (not on the host bind mount).
        scratchTarget: '/work',
        tmpfsSize: '512m',
        timeoutMs: SCAN_TIMEOUT_MS,
        signal: ctx.signal,
        dockerBin: cfg.DOCKER_BIN,
      });
    } catch (e) {
      throw mapContainerError(e);
    }
    if (run.exitCode !== 0) {
      if (isDaemonUnreachable(run.stderrTail)) throw new ModuleError('infra', 'Docker daemon is not reachable');
      // Exit code only: stderr is not forwarded.
      throw new ModuleError('tool', `Scanner exited with code ${run.exitCode}`);
    }

    // 6. Parse the JSON report once. A missing report is an error, never an implicit "no findings".
    const reportPath = join(outDir, 'trivy.json');
    let parsed: unknown;
    try {
      // NOTE (unverified): on Linux the file may be unreadable by the worker (owner 65532); that fails safe here.
      if ((await stat(reportPath)).size > MAX_REPORT_BYTES) throw new Error('too large');
      parsed = JSON.parse(await readFile(reportPath, 'utf8'));
    } catch {
      // No parser message is forwarded (it could quote report content).
      throw new ModuleError('tool', 'Scanner produced no readable report');
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new ModuleError('tool', 'Scanner report could not be parsed');
    }

    let findings: NormalizedFinding[];
    let inventory: InventoryItem[];
    let reported: { name: string; files: string[] }[];
    try {
      findings = deps.adapter.parse(parsed, { targetRoot: '/scan' });
      inventory = mergeLicenses(deps.parseInventory(parsed), deps.parseLicenses(parsed));
      reported = deps.ecosystemsFromResults(parsed);
    } catch {
      throw new ModuleError('tool', 'Scanner report could not be parsed');
    }
    parsed = null; // drop the in-memory report

    if (ctx.signal.aborted) throw new ModuleError('tool', 'Scan cancelled');

    // 7. Which detected ecosystems were really assessed: a lockfile exists AND Trivy reported a result for it.
    const reportedNames = new Set(reported.map((r) => r.name.toLowerCase()));
    const countByEco = new Map<string, number>();
    for (const p of inventory) countByEco.set(p.ecosystem, (countByEco.get(p.ecosystem) ?? 0) + 1);

    const ecosystems: DependencyIngestRequest['ecosystems'] = manifests.ecosystems.map((e) => {
      const assessed = e.lockfiles.length > 0 && reportedNames.has(e.name);
      return {
        name: e.name,
        manifests: e.manifests.slice(0, 500), // the API schema allows at most 500 paths per list
        lockfiles: e.lockfiles.slice(0, 500),
        assessed,
        ...(assessed ? {} : { reasonCode: 'no_lockfile' }),
        packageCount: countByEco.get(e.name) ?? 0,
      };
    });
    // Ecosystems Trivy found on its own (e.g. a Go or Ruby lockfile): they were resolved from a lockfile, so assessed.
    const detected = new Set<string>(manifests.ecosystems.map((e) => e.name));
    for (const r of reported) {
      const name = r.name.toLowerCase();
      if (detected.has(name)) continue;
      detected.add(name);
      const files = r.files.map(cleanRelPath).filter((f): f is string => f !== null);
      ecosystems.push({ name, manifests: [], lockfiles: files.slice(0, 500), assessed: true, packageCount: countByEco.get(name) ?? 0 });
    }

    const version = scannerVersion ?? findings[0]?.scannerVersion ?? 'unknown';
    const fallbackFile = (eco: string) => ecosystems.find((e) => e.name === eco)?.lockfiles[0] ?? 'unknown';
    const packagesTruncated = inventory.length > MAX_PACKAGES;
    const packages = inventory.slice(0, MAX_PACKAGES).map((p) => ({
      ecosystem: p.ecosystem,
      name: p.name,
      version: p.version,
      relationship: p.relationship,
      licenses: p.licenses,
      file: cleanRelPath(p.file) ?? fallbackFile(p.ecosystem),
    }));

    // 8. Deliver. Order matters: dependencies first (they create the scan context), then findings, then the SBOM.
    try {
      await ctx.api.postDependencies(ctx.auditId, {
        moduleId: '05',
        scanner: 'trivy',
        scannerVersion: version,
        db: { updatedAt: db.updatedAt, downloadedAt: db.downloadedAt, version: db.version },
        ecosystems,
        packages,
      });

      for (let i = 0; i < findings.length; i += DEP_FINDINGS_BATCH) {
        const body: FindingsIngestRequest = {
          moduleId: '05',
          scanner: 'trivy',
          scannerVersion: version,
          // Module 05 carries no evidence snippet and no raw advisory payload.
          findings: findings.slice(i, i + DEP_FINDINGS_BATCH).map((f) => {
            const { raw, evidence, ...rest } = f;
            void raw;
            void evidence;
            return { ...rest, scannerVersion: version, file: cleanRelPath(f.file ?? '') ?? undefined };
          }),
        };
        await ctx.api.postFindings(ctx.auditId, body);
      }
    } catch (e) {
      throw mapApiError(e, 'Dependency data');
    }

    // 9. SBOM. A missing or invalid SBOM does not invalidate the scan: it is reported as sbom:false with a code.
    const sbomStatus = await deliverSbom(ctx, deps, cfg, join(outDir, 'sbom.cdx.json'));

    // 10. Outcome. Any ecosystem without a lockfile makes the whole module not_assessed.
    const notAssessed = ecosystems.filter((e) => !e.assessed).map((e) => e.name);
    const fresh = dbFreshness(db.updatedAt, deps.now().toISOString());
    log('dependencies scan finished', {
      auditId: ctx.auditId,
      findingsCount: findings.length,
      packageCount: inventory.length,
      ecosystemCount: ecosystems.length,
      notAssessedCount: notAssessed.length,
      sbom: sbomStatus.ok,
      durationMs: run.durationMs,
    });

    const summary: Record<string, unknown> = {
      scanner: 'trivy',
      scannerVersion: version,
      findingsCount: findings.length,
      packageCount: inventory.length,
      ecosystems: ecosystems.map((e) => ({ name: e.name, assessed: e.assessed })),
      dbUpdatedAt: db.updatedAt,
      dbAgeDays: fresh.ageDays,
      sbom: sbomStatus.ok,
      durationMs: run.durationMs,
      ...(sbomStatus.ok ? {} : { sbomError: sbomStatus.code }),
      ...(packagesTruncated ? { packagesTruncated: true } : {}),
      ...(manifests.truncated ? { manifestScanTruncated: true } : {}),
    };

    if (ecosystems.length === 0) {
      // Truncated walk, and Trivy found nothing either: nothing was assessed, which is not "no dependencies".
      return {
        outcome: 'not_assessed',
        reasonCode: 'no_lockfile',
        reason: 'The workspace was too large to list completely and no lockfile was found in the part that was scanned.',
        summary,
      };
    }
    if (notAssessed.length > 0) {
      return {
        outcome: 'not_assessed',
        reasonCode: 'no_lockfile',
        reason: `No lockfile found for: ${notAssessed.join(', ')}. Exact versions cannot be resolved from a manifest alone.`,
        summary,
      };
    }
    return { outcome: 'completed', summary };
  } finally {
    await rm(jobDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function deliverSbom(
  ctx: ModuleRunContext,
  deps: DependenciesRunnerDeps,
  cfg: ScannerConfig,
  filePath: string,
): Promise<{ ok: true } | { ok: false; code: string }> {
  let sbom: ValidatedSbom;
  try {
    sbom = await deps.validateSbom(filePath);
  } catch (e) {
    return { ok: false, code: e instanceof SbomError ? e.code : 'invalid' };
  }
  const key = sbomObjectKey(ctx.orgId, ctx.auditId);
  try {
    await deps.uploadSbom({ bucket: cfg.S3_BUCKET_REPORTS, key, filePath, sizeBytes: sbom.sizeBytes });
  } catch {
    // Object store trouble is an infrastructure problem: retried by the orchestrator (all posts are idempotent).
    throw new ModuleError('infra', 'Could not upload the SBOM to the object store');
  }
  try {
    await ctx.api.postArtifact(ctx.auditId, { kind: 'sbom_cyclonedx', sizeBytes: sbom.sizeBytes, sha256: sbom.sha256, objectKey: key });
  } catch (e) {
    throw mapApiError(e, 'The SBOM registration');
  }
  return { ok: true };
}

function mapApiError(e: unknown, what: string): ModuleError {
  if (e instanceof ModuleError) return e;
  // 400/403/409: retrying cannot help.
  if (e instanceof ApiError) return new ModuleError('tool', `${what} was rejected by the API (status ${e.status})`);
  return new ModuleError('infra', `Could not deliver ${what.toLowerCase()} to the API`);
}

/**
 * Fills empty license lists from parseLicenses. Its exact return shape is unverified (written in
 * parallel): both "the inventory with licenses merged" and "a list of { name, licenses }" work, and
 * anything else is ignored. Matching is by package name, as Trivy's license results carry PkgName.
 */
function mergeLicenses(inventory: InventoryItem[], lic: unknown): InventoryItem[] {
  const byName = new Map<string, Set<string>>();
  if (Array.isArray(lic)) {
    for (const item of lic) {
      if (item === null || typeof item !== 'object') continue;
      const o = item as Record<string, unknown>;
      const name = typeof o.name === 'string' ? o.name : typeof o.pkgName === 'string' ? o.pkgName : null;
      if (name === null) continue;
      const list = Array.isArray(o.licenses) ? o.licenses : typeof o.license === 'string' ? [o.license] : [];
      const set = byName.get(name) ?? new Set<string>();
      for (const l of list) if (typeof l === 'string' && l !== '') set.add(l);
      byName.set(name, set);
    }
  }
  return inventory.map((p) => {
    if (p.licenses.length > 0) return p;
    const extra = byName.get(p.name);
    return extra && extra.size > 0 ? { ...p, licenses: [...extra].sort() } : p;
  });
}

/** Relative, forward-slash path without '..' segments, or null when it cannot be made safe (or is empty). */
function cleanRelPath(p: string): string | null {
  const f = p.replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/^\/+/, '');
  if (f === '' || f.length > 1000 || f.includes('\0') || f.split('/').includes('..')) return null;
  return f;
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
