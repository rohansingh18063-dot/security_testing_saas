import { randomUUID } from 'node:crypto';
import { chmod, lstat, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { loadScannerConfig } from '../../config.js';
import { log } from '../../log.js';
import { ModuleError, type ModuleRunContext, type ModuleRunResult } from '../../runner.js';
import {
  ContainerError,
  getImageLabel,
  imageExists,
  isDaemonUnreachable,
  runScannerContainer,
  type RunScannerOpts,
} from '../../sandbox/container.js';
import type { LanguageScan } from '../appsec/language-scan.js';

/**
 * One quality-scanner container run per audit, shared by module 09 (quality) and module 10 (architecture).
 *
 * Why: both modules read the same two reports (/out/quality.json and /out/architecture.json) that the
 * one image writes in a single pass over the workspace (dependency-cruiser + madge + the own metrics
 * script, static analysis only, no network). Running it twice would double the cost for no new information.
 *
 * How: the first runner to arrive runs the container, reads BOTH reports into memory (size-capped,
 * regular files only) and deletes its job dir immediately. The in-flight promise is cached per
 * (auditId, workspace dir), so a second runner that starts while the first is still scanning waits for
 * the same run. The entry is dropped as soon as both consumers have taken it, and after a TTL, so
 * nothing is leaked when only ONE of the two modules was selected.
 *
 * Deviation from "cache the output dir": caching the dir would leave a job dir on disk whenever the
 * second module never runs. Holding the (capped) report text in memory has no such failure mode.
 *
 * Fallback: if the cached run failed or the entry is missing (other process, evicted, expired, the
 * first runner was cancelled), the runner simply runs the container itself. Correctness never depends
 * on the cache. Cache scope is this worker PROCESS: with several worker processes each runs once.
 *
 * Privacy: nothing is logged except ids, counts and durations.
 */

export const QUALITY_VERSION_LABEL = 'org.audit.scanner.version';
export const DEFAULT_QUALITY_IMAGE = 'audit-scanner-quality:local';
/** Safety cap on each JSON report read back from the sandbox. */
export const MAX_QUALITY_REPORT_BYTES = 64 * 1024 * 1024;
/** Runner-level wall-clock backstop. The audit-level module timeout normally fires first. */
const SCAN_TIMEOUT_MS = 10 * 60 * 1000;
/** A cached run is forgotten after this long even if the second module never asked for it. */
export const CACHE_TTL_MS = 10 * 60 * 1000;

export type QualityConsumer = '09' | '10';

export interface QualityConfig {
  AUDIT_TMP_DIR: string;
  DOCKER_BIN: string;
  SCANNER_IMAGE_QUALITY: string;
}

/** SCANNER_IMAGE_QUALITY is read here (config.ts belongs to the integrators), same approach as appsec.ts. */
export function loadQualityConfig(): QualityConfig {
  const base = loadScannerConfig(); // AUDIT_TMP_DIR, DOCKER_BIN (validated, with defaults)
  const image = process.env.SCANNER_IMAGE_QUALITY;
  return {
    AUDIT_TMP_DIR: base.AUDIT_TMP_DIR,
    DOCKER_BIN: base.DOCKER_BIN,
    SCANNER_IMAGE_QUALITY: image && image.trim() !== '' ? image.trim() : DEFAULT_QUALITY_IMAGE,
  };
}

export interface QualityReports {
  /** Text of quality.json, or null when the file was not produced. */
  quality: string | null;
  /** Text of architecture.json, or null when the file was not produced. */
  architecture: string | null;
  scannerVersion: string | null;
  durationMs: number;
  /** True when this caller reused a run started by the other module. */
  fromCache: boolean;
}

export interface SharedRunDeps {
  loadConfig: () => QualityConfig;
  imageExists: (image: string, d: { dockerBin: string }) => Promise<boolean>;
  getImageLabel: (image: string, label: string, d: { dockerBin: string }) => Promise<string | null>;
  runContainer: (o: RunScannerOpts) => Promise<{ exitCode: number; durationMs: number; stderrTail: string }>;
  /** Test seam: the cache TTL. */
  cacheTtlMs: number;
}

export const defaultSharedRunDeps: SharedRunDeps = {
  loadConfig: loadQualityConfig,
  imageExists,
  getImageLabel,
  runContainer: runScannerContainer,
  cacheTtlMs: CACHE_TTL_MS,
};

interface CacheEntry {
  promise: Promise<Omit<QualityReports, 'fromCache'>>;
  consumed: Set<QualityConsumer>;
  timer: NodeJS.Timeout;
}
const cache = new Map<string, CacheEntry>();

function dropEntry(key: string, entry: CacheEntry): void {
  clearTimeout(entry.timer);
  if (cache.get(key) === entry) cache.delete(key);
}

/** Test helper: forgets every cached run. */
export function resetQualityRunCache(): void {
  for (const [k, e] of cache) dropEntry(k, e);
}

/** Number of cached runs (tests assert nothing is leaked). */
export function qualityRunCacheSize(): number {
  return cache.size;
}

/**
 * Applicability, shared by both runners. Null means "go ahead and scan".
 * - no JS/TS/Python file at all: not_applicable (same rule as module 01);
 * - source files exist but none is JS/TS: the scanner only understands JS/TS imports, so the module is
 *   honestly 'not_assessed' (an empty graph would look like "no structure found").
 * A truncated walk never concludes "none": it falls through to a real scan.
 */
export function applicabilityResult(langs: LanguageScan): ModuleRunResult | null {
  if (langs.total === 0 && !langs.truncated) {
    return {
      outcome: 'not_applicable',
      reasonCode: 'no_supported_source_files',
      reason: 'No JavaScript, TypeScript or Python source files were found, so there is nothing to analyse.',
    };
  }
  const jsTs = (langs.counts.javascript ?? 0) + (langs.counts.typescript ?? 0);
  if (jsTs === 0 && !langs.truncated) {
    return {
      outcome: 'not_assessed',
      reasonCode: 'language_not_supported',
      reason: 'Only JavaScript and TypeScript code is analysed so far; this project has Python code only.',
    };
  }
  return null;
}

export function mapContainerError(e: unknown): ModuleError {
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

/**
 * Reads one report. Only a regular file is read: the output dir is writable by the container, and a
 * symlink planted there would otherwise make the worker read (and forward) an arbitrary host file.
 */
async function readReport(path: string): Promise<string | null> {
  let st;
  try {
    st = await lstat(path);
  } catch {
    return null;
  }
  if (!st.isFile()) return null;
  if (st.size > MAX_QUALITY_REPORT_BYTES) throw new ModuleError('tool', 'Scanner report is too large');
  try {
    // NOTE (unverified): on a Linux host the report may be owned by uid 65532 with mode 0600;
    // if the worker cannot read it, widen the umask in the image (same note as the other runners).
    return await readFile(path, 'utf8');
  } catch {
    return null;
  }
}

/** Runs the container once and returns both reports. Always removes its job dir. */
async function runOnce(
  ctx: ModuleRunContext,
  targetDir: string,
  consumer: QualityConsumer,
  deps: SharedRunDeps,
): Promise<Omit<QualityReports, 'fromCache'>> {
  const cfg = deps.loadConfig();
  const docker = { dockerBin: cfg.DOCKER_BIN };

  // 1. Image and version. A missing image is a setup problem, not a clean result.
  let scannerVersion: string | null;
  try {
    if (!(await deps.imageExists(cfg.SCANNER_IMAGE_QUALITY, docker))) {
      throw new ModuleError('tool', 'Scanner image not built');
    }
    scannerVersion = await deps.getImageLabel(cfg.SCANNER_IMAGE_QUALITY, QUALITY_VERSION_LABEL, docker);
  } catch (e) {
    throw mapContainerError(e);
  }

  // 2. Per-run job dir (0700) with a world-writable inner out dir (the container user is 65532);
  //    chmod defeats the umask.
  const jobDir = await mkdtemp(join(resolve(cfg.AUDIT_TMP_DIR), 'scanqa-'));
  try {
    await chmod(jobDir, 0o700);
    const outDir = join(jobDir, 'out');
    await mkdir(outDir, { mode: 0o777 });
    await chmod(outDir, 0o777);

    let run;
    try {
      run = await deps.runContainer({
        image: cfg.SCANNER_IMAGE_QUALITY,
        name: `audit-scan-qa-${consumer}-${randomUUID().slice(0, 12)}`,
        targetDir,
        outDir,
        memory: '2g', // dependency-cruiser builds the whole import graph in memory
        cpus: '2',
        timeoutMs: SCAN_TIMEOUT_MS,
        signal: ctx.signal,
        dockerBin: cfg.DOCKER_BIN,
      });
    } catch (e) {
      throw mapContainerError(e);
    }

    // scan.sh must exit 0 even when it finds issues (it only reports); anything else is a failure.
    if (run.exitCode !== 0) {
      if (isDaemonUnreachable(run.stderrTail)) throw new ModuleError('infra', 'Docker daemon is not reachable');
      // Exit code only: stderr may quote scanned code and is not forwarded.
      throw new ModuleError('tool', `Scanner exited with code ${run.exitCode}`);
    }

    const quality = await readReport(join(outDir, 'quality.json'));
    const architecture = await readReport(join(outDir, 'architecture.json'));
    log('quality scan finished', { auditId: ctx.auditId, consumer, durationMs: run.durationMs });
    return { quality, architecture, scannerVersion, durationMs: run.durationMs };
  } finally {
    await rm(jobDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * Returns the reports for this audit, running the container at most once per (audit, workspace) when
 * both modules run in this process. `consumer` identifies the caller so the entry can be released
 * after both modules have taken it.
 */
export async function obtainQualityReports(
  ctx: ModuleRunContext,
  targetDir: string,
  consumer: QualityConsumer,
  deps: SharedRunDeps = defaultSharedRunDeps,
): Promise<QualityReports> {
  const key = `${ctx.auditId}\u0000${targetDir}`;

  const existing = cache.get(key);
  if (existing && !existing.consumed.has(consumer)) {
    try {
      const r = await existing.promise;
      existing.consumed.add(consumer);
      if (existing.consumed.size >= 2) dropEntry(key, existing);
      return { ...r, fromCache: true };
    } catch {
      // The other runner's run failed (or was cancelled by ITS signal). Forget it and try ourselves,
      // unless we were cancelled too.
      dropEntry(key, existing);
      if (ctx.signal.aborted) throw new ModuleError('tool', 'Scan cancelled');
    }
  } else if (existing) {
    // Same consumer again (an orchestrator retry): a fresh run replaces the stale entry.
    dropEntry(key, existing);
  }

  const promise = runOnce(ctx, targetDir, consumer, deps);
  const timer = setTimeout(() => {
    const e = cache.get(key);
    if (e && e.promise === promise) dropEntry(key, e);
  }, deps.cacheTtlMs);
  timer.unref();
  const entry: CacheEntry = { promise, consumed: new Set(), timer };
  cache.set(key, entry);
  try {
    const r = await promise;
    entry.consumed.add(consumer);
    if (entry.consumed.size >= 2) dropEntry(key, entry);
    return { ...r, fromCache: false };
  } catch (e) {
    dropEntry(key, entry);
    throw e;
  }
}
