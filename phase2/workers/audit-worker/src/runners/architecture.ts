import type { ArchitectureIngestRequest } from '@audit/shared';
import { ApiError } from '../api-client.js';
import type { Phase2ApiMethods } from '../api-client.phase2.js';
import { log } from '../log.js';
import { ModuleError, type ModuleRunner, type ModuleRunContext, type ModuleRunResult } from '../runner.js';
import { scanLanguages, type LanguageScan } from './appsec/language-scan.js';
import { parseArchitecture } from './quality/adapters.js';
import { sanitizeGraph } from './quality/sanitize.js';
import {
  applicabilityResult,
  defaultSharedRunDeps,
  obtainQualityReports,
  type QualityReports,
} from './quality/shared-run.js';
import { DIAGRAM_KEYS, type ArchitectureParts } from './quality/types.js';

/**
 * Architecture module (10): import graph of the project as three diagrams (folders, modules, system).
 *
 * Evidence rules (enforced again here, see quality/sanitize.ts): a solid ("confirmed") edge must point
 * at the file:line of a real import statement; heuristics (folder naming and similar) are 'inferred'
 * and drawn dashed. No finding is produced: the graph is its own table (migration 0017).
 *
 * Honest scope: Python-only projects are 'not_assessed'; a graph cut at the node/edge caps says
 * truncated: true instead of pretending to be complete.
 *
 * Container sharing: module 09 reads the same container run (see quality/shared-run.ts).
 * Privacy: node labels, paths and notes are repo-derived hostile text: stored and shown as text only,
 * never logged here (counts and ids only).
 */

/** Name sent as `scanner` with the graph request (same image as module 09). */
export const ARCHITECTURE_SCANNER_NAME = 'audit-quality';

export interface ArchitectureRunnerDeps {
  scanLanguages: (root: string) => Promise<LanguageScan>;
  obtain: (ctx: ModuleRunContext, targetDir: string) => Promise<QualityReports>;
  parseArchitecture: (raw: string | object) => ArchitectureParts;
}

const defaultDeps: ArchitectureRunnerDeps = {
  scanLanguages,
  obtain: (ctx, targetDir) => obtainQualityReports(ctx, targetDir, '10', defaultSharedRunDeps),
  parseArchitecture,
};

export function createArchitectureRunner(overrides: Partial<ArchitectureRunnerDeps> = {}): ModuleRunner {
  const deps = { ...defaultDeps, ...overrides };
  return {
    moduleId: '10',
    run: (ctx) => runArchitecture(ctx, deps),
  };
}

/** The runner the registry uses. */
export const architectureRunner: ModuleRunner = createArchitectureRunner();

async function runArchitecture(ctx: ModuleRunContext, deps: ArchitectureRunnerDeps): Promise<ModuleRunResult> {
  const targetDir = await ctx.workspaceDir();

  // 1. Applicability first.
  const langs = await deps.scanLanguages(targetDir);
  const skip = applicabilityResult(langs);
  if (skip) return { ...skip, summary: { scanner: ARCHITECTURE_SCANNER_NAME, languages: [] } };

  // 2. One container run shared with module 09 (falls back to running it ourselves).
  const reports = await deps.obtain(ctx, targetDir);
  if (reports.architecture === null) throw new ModuleError('tool', 'Scanner produced no report');

  // 3. Parse and normalise. The parser error text is never forwarded.
  const version = reports.scannerVersion ?? 'unknown';
  let body: ArchitectureIngestRequest;
  try {
    const parts = deps.parseArchitecture(reports.architecture);
    body = {
      moduleId: '10',
      scanner: ARCHITECTURE_SCANNER_NAME,
      scannerVersion: version,
      // Always all three diagrams, in a fixed order, so the API never has to guess what is missing.
      diagrams: DIAGRAM_KEYS.map((diagram) => ({ diagram, ...sanitizeGraph(parts[diagram]) })),
    };
  } catch {
    throw new ModuleError('tool', 'Scanner report could not be parsed');
  }

  if (ctx.signal.aborted) throw new ModuleError('tool', 'Scan cancelled');

  // 4. Post BEFORE returning completed. Idempotent endpoint (ON CONFLICT DO NOTHING).
  try {
    await (ctx.api as ModuleRunContext['api'] & Phase2ApiMethods).postArchitecture(ctx.auditId, body);
  } catch (e) {
    if (e instanceof ApiError) throw new ModuleError('tool', `Graph was rejected by the API (status ${e.status})`);
    throw new ModuleError('infra', 'Could not deliver the graph to the API');
  }

  const counts = Object.fromEntries(
    body.diagrams.map((d) => [d.diagram, { nodes: d.nodes.length, edges: d.edges.length, truncated: d.truncated }]),
  );
  log('architecture scan finished', {
    auditId: ctx.auditId,
    nodes: body.diagrams.reduce((n, d) => n + d.nodes.length, 0),
    edges: body.diagrams.reduce((n, d) => n + d.edges.length, 0),
    fromCache: reports.fromCache,
    durationMs: reports.durationMs,
  });

  return {
    outcome: 'completed',
    summary: {
      scanner: ARCHITECTURE_SCANNER_NAME,
      scannerVersion: version,
      diagrams: counts,
      truncated: body.diagrams.some((d) => d.truncated),
      languages: langs.languages,
      durationMs: reports.durationMs,
    },
  };
}
