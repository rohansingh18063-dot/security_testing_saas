import { randomUUID } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { API_ROUTES_SCANNER_NAME, parseApiRoutes, type ApiRoutesExtraction } from '@audit/scanners';
import type { AdapterContext, ApiEndpointDto, FindingsIngestRequest, NormalizedFinding, Severity } from '@audit/shared';
import { ApiError, type ApiClient } from '../api-client.js';
import type { Phase2CApiMethods } from '../api-client.phase2-c.js';
import { loadScannerConfig } from '../config.js';
import { log } from '../log.js';
import { ModuleError, type ModuleRunContext, type ModuleRunResult, type ModuleRunner } from '../runner.js';
import {
  ContainerError,
  getImageLabel,
  imageExists,
  isDaemonUnreachable,
  runScannerContainer,
  type RunScannerOpts,
} from '../sandbox/container.js';
import { APPSEC_FINDINGS_BATCH, APPSEC_VERSION_LABEL, DEFAULT_RULES_DIR, DEFAULT_SEMGREP_IMAGE } from './appsec.js';
import { scanLanguages, type LanguageScan } from './appsec/language-scan.js';
import { cleanText, safeRelPath } from './db/text.js';

/**
 * API discovery module (03): an inventory of the HTTP endpoints the code declares.
 *
 * Same sandbox as the AppSec module: the semgrep image, no network, the workspace read-only at /scan, our own
 * rules read-only at /rules (never fetched), output in /out/semgrep.json. Only the API route rules are mounted
 * (RULES_DIR/api-routes), so none of the AppSec rules run here. Scanned code is never executed.
 *
 * Honest scope: route extraction is best effort per supported framework (see the adapter). An empty list means
 * "no routes of a supported framework were recognised", not "the code has no API". The `auth` field is a
 * heuristic about NAMES (an auth-looking middleware/decorator), not a statement about protection.
 *
 * The inventory goes to its own table through POST /v1/internal/audits/:id/api-inventory (not findings). The only
 * findings are the adapter's heuristic ones; this runner caps them at 'low' severity and guarantees heuristic wording.
 *
 * Privacy: no finding or endpoint field is logged (counts, ids and durations only). The raw semgrep output
 * (matched source lines) is never posted.
 *
 * Config: SCANNER_IMAGE_SEMGREP and RULES_DIR as for module 01, plus the optional API_ROUTES_RULES_DIR (default
 * RULES_DIR/api-routes), read here from the environment because config.ts belongs to the integrators.
 */

export const API_DISCOVERY_VERSION_LABEL = APPSEC_VERSION_LABEL;
/** Matches ApiInventoryIngestRequestSchema (shared api-inventory-api.ts): at most 5000 endpoints and 50 params each. */
export const MAX_ENDPOINTS = 5000;
const MAX_PARAMS = 50;
/** Runner-level wall-clock backstop. The audit-level module timeout normally fires first. */
const SCAN_TIMEOUT_MS = 10 * 60 * 1000;

export interface ApiDiscoveryConfig {
  AUDIT_TMP_DIR: string;
  DOCKER_BIN: string;
  SCANNER_IMAGE_SEMGREP: string;
  API_ROUTES_RULES_DIR: string;
}

export interface ApiDiscoveryRunnerDeps {
  loadConfig: () => ApiDiscoveryConfig;
  imageExists: (image: string, d: { dockerBin: string }) => Promise<boolean>;
  getImageLabel: (image: string, label: string, d: { dockerBin: string }) => Promise<string | null>;
  runContainer: (o: RunScannerOpts) => Promise<{ exitCode: number; durationMs: number; stderrTail: string }>;
  rulesDirExists: (dir: string) => Promise<boolean>;
  scanLanguages: (root: string) => Promise<LanguageScan>;
  /** The route extraction adapter (pure). */
  parseRoutes: (raw: object, ctx: AdapterContext) => ApiRoutesExtraction;
}

function defaultLoadConfig(): ApiDiscoveryConfig {
  const base = loadScannerConfig();
  const env = (k: string) => {
    const v = process.env[k];
    return v && v.trim() !== '' ? v.trim() : undefined;
  };
  return {
    AUDIT_TMP_DIR: base.AUDIT_TMP_DIR,
    DOCKER_BIN: base.DOCKER_BIN,
    SCANNER_IMAGE_SEMGREP: env('SCANNER_IMAGE_SEMGREP') ?? DEFAULT_SEMGREP_IMAGE,
    API_ROUTES_RULES_DIR: env('API_ROUTES_RULES_DIR') ?? join(env('RULES_DIR') ?? DEFAULT_RULES_DIR, 'api-routes'),
  };
}

const defaultDeps: ApiDiscoveryRunnerDeps = {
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
  parseRoutes: (raw, ctx) => parseApiRoutes(raw, ctx),
};

export function createApiDiscoveryRunner(overrides: Partial<ApiDiscoveryRunnerDeps> = {}): ModuleRunner {
  const deps = { ...defaultDeps, ...overrides };
  return { moduleId: '03', run: (ctx) => runApiDiscovery(ctx, deps) };
}

/** The runner the registry uses. */
export const apiDiscoveryRunner: ModuleRunner = createApiDiscoveryRunner();

const AUTH_VALUES = new Set<ApiEndpointDto['auth']>(['none_detected', 'middleware_detected', 'unknown']);

export interface SanitizedInventory {
  endpoints: Omit<ApiEndpointDto, 'id'>[];
  frameworks: string[];
  /** Endpoints dropped because they could not satisfy the ingest schema (bad path text, file, line...). */
  dropped: number;
  truncated: boolean;
}

/**
 * Brings adapter output inside the ingest schema's bounds before posting. Everything is repository text: control
 * characters are stripped, lengths capped, and a record that cannot be made valid is dropped and counted (a single
 * odd route must not make the whole POST fail with a 400). De-duplicates on the database unique key.
 */
export function sanitizeInventory(raw: ApiRoutesExtraction['endpoints'], alreadyTruncated: boolean): SanitizedInventory {
  const seen = new Set<string>();
  const endpoints: SanitizedInventory['endpoints'] = [];
  let dropped = 0;
  let truncated = alreadyTruncated;
  for (const e of raw) {
    const method = typeof e.method === 'string' && /^[A-Za-z]{1,20}$/.test(e.method) ? e.method.toUpperCase() : null;
    const path = cleanText(e.path, 1000);
    const file = safeRelPath(e.file);
    const line = Number.isInteger(e.line) && e.line >= 1 && e.line <= 10_000_000 ? e.line : null;
    const framework = typeof e.framework === 'string' ? e.framework.toLowerCase().replace(/[^a-z0-9_.-]/g, '').slice(0, 100) : '';
    if (method === null || path === '' || file === null || line === null || framework === '' || file.includes('\\')) {
      dropped++;
      continue;
    }
    const key = `${method}\u0000${path}\u0000${file}\u0000${line}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (endpoints.length >= MAX_ENDPOINTS) {
      truncated = true;
      continue;
    }
    const params = [...new Set((Array.isArray(e.params) ? e.params : []).map((p) => cleanText(p, 100)).filter((p) => p !== ''))].slice(0, MAX_PARAMS);
    endpoints.push({
      method,
      path,
      framework,
      file,
      line,
      auth: AUTH_VALUES.has(e.auth) ? e.auth : 'unknown',
      params,
    });
  }
  return { endpoints, frameworks: [...new Set(endpoints.map((e) => e.framework))].sort(), dropped, truncated };
}

const SEVERITY_RANK: Record<Severity, number> = { info: 0, low: 1, medium: 2, high: 3, critical: 4 };

/**
 * Module 03 only reports heuristics. Whatever the adapter says, a finding here is at most 'low', never 'confirmed',
 * always worded as a heuristic, and never carries raw scanner output.
 */
export function constrainFindings(findings: NormalizedFinding[], version: string): NormalizedFinding[] {
  return findings.map((f) => {
    const { raw: _raw, evidence: _evidence, ...rest } = f;
    const description = f.description ?? '';
    return {
      ...rest,
      moduleId: '03',
      scannerVersion: version,
      severity: SEVERITY_RANK[f.severity] > SEVERITY_RANK.low ? 'low' : f.severity,
      confidence: f.confidence === 'confirmed' ? 'likely' : f.confidence,
      description: /heuristic/i.test(`${f.title} ${description}`)
        ? description
        : `${description} This is a heuristic based on names in the code, not a confirmed gap.`.trim(),
    };
  });
}

async function runApiDiscovery(ctx: ModuleRunContext, deps: ApiDiscoveryRunnerDeps): Promise<ModuleRunResult> {
  const cfg = deps.loadConfig();
  const docker = { dockerBin: cfg.DOCKER_BIN };
  const targetDir = await ctx.workspaceDir();

  // 1. Applicability first: the supported frameworks are JavaScript/TypeScript and Python. A truncated walk with
  //    zero hits is NOT proof of absence, so it falls through to a real scan.
  const langs = await deps.scanLanguages(targetDir);
  if (langs.total === 0 && !langs.truncated) {
    return {
      outcome: 'not_applicable',
      reasonCode: 'no_supported_source_files',
      reason: 'No JavaScript, TypeScript or Python source files were found, so there are no API routes to look for.',
      summary: { scanner: API_ROUTES_SCANNER_NAME, languages: [] },
    };
  }

  // 2. Image and version. A missing image is a setup problem, not a clean result.
  let scannerVersion: string | null;
  try {
    if (!(await deps.imageExists(cfg.SCANNER_IMAGE_SEMGREP, docker))) {
      throw new ModuleError('tool', 'Scanner image not built');
    }
    scannerVersion = await deps.getImageLabel(cfg.SCANNER_IMAGE_SEMGREP, API_DISCOVERY_VERSION_LABEL, docker);
  } catch (e) {
    throw mapContainerError(e);
  }

  // 3. Rules. Without rules semgrep would "succeed" with zero routes, which must never look like an empty API.
  const rulesDir = resolve(cfg.API_ROUTES_RULES_DIR);
  if (!(await deps.rulesDirExists(rulesDir))) {
    throw new ModuleError('tool', 'API route rules directory not found (set API_ROUTES_RULES_DIR or RULES_DIR)');
  }

  // 4. Per-run job dir (0700) with a world-writable inner out dir (the container user is 65532).
  const jobDir = await mkdtemp(join(resolve(cfg.AUDIT_TMP_DIR), 'scan03-'));
  try {
    await chmod(jobDir, 0o700);
    const outDir = join(jobDir, 'out');
    await mkdir(outDir, { mode: 0o777 });
    await chmod(outDir, 0o777);

    let run;
    try {
      run = await deps.runContainer({
        image: cfg.SCANNER_IMAGE_SEMGREP,
        name: `audit-scan-03-${randomUUID().slice(0, 12)}`,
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
      // Exit code only: stderr may quote scanned code and is not forwarded.
      throw new ModuleError('tool', `Scanner exited with code ${run.exitCode}`);
    }

    // 5. Parse. A missing report is an error, never an implicit "no routes".
    let rawReport: string;
    try {
      rawReport = await readFile(join(outDir, 'semgrep.json'), 'utf8');
    } catch {
      throw new ModuleError('tool', 'Scanner produced no report');
    }

    let extraction: ApiRoutesExtraction;
    let scanErrorCount = 0;
    try {
      const parsed: unknown = JSON.parse(rawReport);
      const errs = (parsed as { errors?: unknown })?.errors;
      if (Array.isArray(errs)) scanErrorCount = errs.length;
      extraction = deps.parseRoutes(parsed as object, { targetRoot: targetDir });
    } catch {
      // The parser error text is not forwarded (it could quote report content).
      throw new ModuleError('tool', 'Scanner report could not be parsed');
    }
    rawReport = '';

    if (ctx.signal.aborted) throw new ModuleError('tool', 'Scan cancelled');

    const version = scannerVersion ?? extraction.scannerVersion ?? 'unknown';
    const inventory = sanitizeInventory(extraction.endpoints, extraction.truncated);
    const findings = constrainFindings(extraction.findings, version);

    // 6. Post BEFORE returning completed: the inventory first (own table), then the heuristic findings. Idempotent.
    // The cast lets this file compile before the two small api-client.ts edits are merged (harmless afterwards).
    const api = ctx.api as ApiClient & Phase2CApiMethods;
    try {
      await api.postApiInventory(ctx.auditId, {
        moduleId: '03',
        scanner: API_ROUTES_SCANNER_NAME,
        scannerVersion: version,
        endpoints: inventory.endpoints,
        truncated: inventory.truncated,
      });
      for (let i = 0; i < findings.length; i += APPSEC_FINDINGS_BATCH) {
        const body: FindingsIngestRequest = {
          moduleId: '03',
          scanner: API_ROUTES_SCANNER_NAME,
          scannerVersion: version,
          findings: findings.slice(i, i + APPSEC_FINDINGS_BATCH),
        };
        await api.postFindings(ctx.auditId, body);
      }
    } catch (e) {
      if (e instanceof ApiError) {
        // 400 (a bound or format the API rejects), 403, 409 (module not running): retrying cannot help.
        throw new ModuleError('tool', `Inventory was rejected by the API (status ${e.status})`);
      }
      throw new ModuleError('infra', 'Could not deliver the inventory to the API');
    }

    log('api discovery finished', {
      auditId: ctx.auditId,
      endpointCount: inventory.endpoints.length,
      findingsCount: findings.length,
      durationMs: run.durationMs,
    });

    return {
      outcome: 'completed',
      summary: {
        scanner: API_ROUTES_SCANNER_NAME,
        scannerVersion: version,
        endpointCount: inventory.endpoints.length,
        frameworks: inventory.frameworks,
        dynamicPathCount: extraction.dynamicCount,
        unresolvedMounts: extraction.unresolvedMounts,
        endpointsDropped: inventory.dropped,
        findingsCount: findings.length,
        languages: langs.languages,
        languageScanTruncated: langs.truncated,
        scanErrorCount,
        truncated: inventory.truncated,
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
