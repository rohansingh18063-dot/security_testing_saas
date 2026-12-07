import type { AdapterContext, NormalizedFinding, ScannerAdapter, Severity } from '@audit/shared';
import { parseJsonInput, toRelativePath } from './paths.js';

/**
 * Adapter for the quality scanner (module 09, Code quality). Input is /out/quality.json as written
 * by workers/scanners/quality/assemble.mjs. Pure: no I/O, never throws.
 *
 * Product rules for this module:
 *  - findings are maintainability hints (low/info, confidence 'likely'); nothing here claims a bug
 *    or a vulnerability;
 *  - titles are fixed plain-language text; repo-derived text (paths, function names) appears only
 *    in the description, stripped of control characters and length-capped;
 *  - a tool that failed is NOT treated as "no problems": see qualityAssessment().
 */

export const QUALITY_SCANNER_NAME = 'quality';
/** Version of OUR scripts (metrics.mjs, assemble.mjs, this adapter). Tool versions are in quality.json. */
export const QUALITY_SCANNER_VERSION = '1.0.0';

/** A file longer than this many lines is reported (info). */
export const LARGE_FILE_LINES = 1000;
/** A function scoring above this (estimated cyclomatic complexity) is reported (low). */
export const COMPLEX_FUNCTION_SCORE = 25;

export const MAX_CYCLE_FINDINGS = 200;
export const MAX_LARGE_FILE_FINDINGS = 200;
export const MAX_COMPLEX_FINDINGS = 200;
/** Hard cap on all findings from one scan. */
export const MAX_QUALITY_FINDINGS = 600;
const MAX_CYCLE_LENGTH = 50;
const MAX_FILE = 500;
const MAX_NAME = 100;
const MAX_ORPHANS = 2000;
const CYCLE_FILES_IN_TEXT = 6;

const SEVERITY_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };

export type ToolStatus = 'ok' | 'failed';

/** Shape of quality.json as this adapter reads it. Everything is validated at run time. */
export interface QualityDocument {
  schema?: string;
  tools?: { dependencyCruiser?: string | null; madge?: string | null; typescript?: string | null };
  status?: { metrics?: ToolStatus; depcruise?: ToolStatus; madgeCircular?: ToolStatus; madgeOrphans?: ToolStatus };
  metrics?: {
    filesAnalysed?: number;
    largeFiles?: { file?: string; lines?: number }[];
    complexFunctions?: { file?: string; name?: string; line?: number; complexity?: number }[];
    truncated?: boolean;
  } | null;
  depcruiseCycles?: { from?: unknown; to?: unknown; cycle?: unknown }[];
  madgeCycles?: unknown[];
  orphanModules?: unknown[];
}

/**
 * Metrics in the shape of CodeQualityDto.metrics (contract 4) plus the top-level truncated flag.
 * Local types, structurally identical to the shared DTO; auditId is added by the runner.
 */
export interface QualityMetrics {
  filesAnalysed: number;
  largeFiles: { file: string; lines: number }[];
  complexFunctions: { file: string; name: string; complexity: number }[];
  circularDependencies: string[][];
  orphanModules: string[];
}
export interface QualityParseResult {
  /** What was actually assessed. The runner must not report a check as passed when false. */
  assessment: { metrics: boolean; cycles: boolean };
  metrics: QualityMetrics | null;
  truncated: boolean;
  /** Pieces behind the findings, exposed for the runner and tests. */
  cycles: string[][];
  /** Same as metrics.complexFunctions but with the line of each function (the DTO has no line). */
  complexWithLines: { file: string; name: string; complexity: number; line: number | null }[];
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/g;
// Non-global twin for .test(): a /g regex keeps lastIndex state between calls.
// eslint-disable-next-line no-control-regex
const CONTROL_ANY = /[\u0000-\u001f\u007f]/;

/** Strip control characters and cap length. Repo-derived text is hostile until proven otherwise. */
function clean(s: string, max: number): string {
  const t = s.replace(CONTROL, ' ');
  return t.length <= max ? t : t.slice(0, max - 1) + '…';
}

/** A usable relative path or null (absolute leftovers, '..' segments and control chars are dropped). */
function safePath(p: unknown, root: string): string | null {
  if (typeof p !== 'string' || p === '') return null;
  // An absolute path outside the scanned root would otherwise lose its leading slash in
  // toRelativePath and look like a file inside the repo.
  const n = p.replace(/\\/g, '/');
  if (n.startsWith('/') || /^[a-zA-Z]:\//.test(n)) {
    const r = root.replace(/\\/g, '/').replace(/\/+$/, '');
    if (!n.toLowerCase().startsWith(r.toLowerCase() + '/')) return null;
  }
  const rel = toRelativePath(p, root);
  if (rel === '' || rel.startsWith('/') || /^[a-zA-Z]:/.test(rel) || rel.split('/').includes('..')) return null;
  if (CONTROL_ANY.test(rel)) return null;
  return rel.length <= MAX_FILE ? rel : null;
}

function posInt(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 ? v : null;
}

/** Rotate a cycle so it starts at its smallest path (keeps direction), so the same loop always looks the same. */
function canonicalCycle(files: string[]): string[] {
  let best = 0;
  for (let i = 1; i < files.length; i++) if (files[i]! < files[best]!) best = i;
  return [...files.slice(best), ...files.slice(0, best)];
}

/** One depcruise violation: from -> to -> ...cycle (which ends back at `from`). Names are strings or {name}. */
function depcruiseCycleFiles(entry: { from?: unknown; to?: unknown; cycle?: unknown }, root: string): string[] | null {
  const names: unknown[] = [entry.from];
  if (Array.isArray(entry.cycle) && entry.cycle.length > 0) {
    for (const c of entry.cycle) names.push(typeof c === 'string' ? c : (c as { name?: unknown } | null)?.name);
  } else {
    names.push(entry.to);
  }
  const files: string[] = [];
  for (const n of names) {
    const p = safePath(n, root);
    if (p === null) return null; // one bad entry: ignore the whole cycle rather than guess
    files.push(p);
  }
  if (files.length > 1 && files[files.length - 1] === files[0]) files.pop();
  return files;
}

function collectCycles(doc: QualityDocument, root: string): { cycles: string[][]; assessed: boolean } {
  const useDepcruise = doc.status?.depcruise === 'ok';
  const useMadge = !useDepcruise && doc.status?.madgeCircular === 'ok';
  const raw: string[][] = [];
  if (useDepcruise && Array.isArray(doc.depcruiseCycles)) {
    for (const e of doc.depcruiseCycles) {
      if (!e || typeof e !== 'object') continue;
      const f = depcruiseCycleFiles(e, root);
      if (f && f.length > 0) raw.push(f);
    }
  } else if (useMadge && Array.isArray(doc.madgeCycles)) {
    // madge gives each loop as a list of files; it may or may not repeat the first at the end.
    for (const c of doc.madgeCycles) {
      if (!Array.isArray(c)) continue;
      const f: string[] = [];
      let ok = true;
      for (const n of c) {
        const p = safePath(n, root);
        if (p === null) { ok = false; break; }
        f.push(p);
      }
      if (ok && f.length > 1 && f[f.length - 1] === f[0]) f.pop();
      if (ok && f.length > 0) raw.push(f);
    }
  }
  // Dependency-cruiser and madge decompose loops differently, so the two lists are never merged.
  const seen = new Set<string>();
  const cycles: string[][] = [];
  for (const f of raw) {
    const c = canonicalCycle(f.slice(0, MAX_CYCLE_LENGTH));
    const key = c.join('\0');
    if (seen.has(key)) continue;
    seen.add(key);
    cycles.push(c);
  }
  cycles.sort((a, b) => a.length - b.length || a.join('\0').localeCompare(b.join('\0')));
  return { cycles: cycles.slice(0, MAX_CYCLE_FINDINGS), assessed: useDepcruise || useMadge };
}

function load(rawOutput: string | object): QualityDocument | null {
  try {
    if (typeof rawOutput === 'string' && rawOutput.trim() === '') return null;
    const data = parseJsonInput(rawOutput, 'quality');
    if (data === null || typeof data !== 'object' || Array.isArray(data)) return null;
    return data as QualityDocument;
  } catch {
    return null;
  }
}

/**
 * Turn quality.json into the metrics the API stores (and the cycle list behind the findings).
 * `assessment` says which parts really ran: metrics (line counts, complexity) and cycles. A missing
 * or malformed document gives assessment {false,false} and metrics null.
 */
export function parseQualityDocument(rawOutput: string | object, ctx: AdapterContext): QualityParseResult {
  const empty: QualityParseResult = {
    assessment: { metrics: false, cycles: false },
    metrics: null,
    truncated: false,
    cycles: [],
    complexWithLines: [],
  };
  try {
    const doc = load(rawOutput);
    if (!doc) return empty;
    const root = ctx.targetRoot;
    const { cycles, assessed: cyclesAssessed } = collectCycles(doc, root);

    const m = doc.metrics;
    const metricsOk = doc.status?.metrics === 'ok' && !!m && typeof m === 'object' && typeof m.filesAnalysed === 'number';

    let metrics: QualityMetrics | null = null;
    const complexWithLines: QualityParseResult['complexWithLines'] = [];
    if (metricsOk && m) {
      const largeFiles: QualityMetrics['largeFiles'] = [];
      for (const f of Array.isArray(m.largeFiles) ? m.largeFiles : []) {
        const file = safePath(f?.file, root);
        const lines = posInt(f?.lines);
        if (file && lines !== null) largeFiles.push({ file, lines });
      }
      const complexFunctions: QualityMetrics['complexFunctions'] = [];
      for (const f of Array.isArray(m.complexFunctions) ? m.complexFunctions : []) {
        const file = safePath(f?.file, root);
        const complexity = posInt(f?.complexity);
        if (file && complexity !== null) {
          const name = clean(typeof f?.name === 'string' ? f.name : '<anonymous>', MAX_NAME);
          complexFunctions.push({ file, name, complexity });
          complexWithLines.push({ file, name, complexity, line: posInt(f?.line) });
        }
      }
      const orphans: string[] = [];
      if (doc.status?.madgeOrphans === 'ok' && Array.isArray(doc.orphanModules)) {
        for (const o of doc.orphanModules) {
          const p = safePath(o, root);
          if (p) orphans.push(p);
          if (orphans.length >= MAX_ORPHANS) break;
        }
      }
      orphans.sort();
      metrics = {
        filesAnalysed: Math.max(0, Math.floor(m.filesAnalysed as number)),
        largeFiles,
        complexFunctions,
        circularDependencies: cyclesAssessed ? cycles : [],
        orphanModules: orphans,
      };
    }
    return {
      assessment: { metrics: metricsOk, cycles: cyclesAssessed },
      metrics,
      truncated: m?.truncated === true,
      cycles: cyclesAssessed ? cycles : [],
      complexWithLines,
    };
  } catch {
    return empty;
  }
}

function base(): Pick<NormalizedFinding, 'scanner' | 'scannerVersion' | 'moduleId' | 'confidence' | 'cwe'> {
  return {
    scanner: QUALITY_SCANNER_NAME,
    scannerVersion: QUALITY_SCANNER_VERSION,
    moduleId: '09',
    // Static analysis of the text: the file really is long / the import loop really is in the imports.
    // Whether it matters is a judgement call, so never 'confirmed' as a problem.
    confidence: 'likely',
    cwe: [],
  };
}

/** Adapter for module 09. Produces NormalizedFinding[] only for the parts that were assessed. */
export const qualityAdapter: ScannerAdapter = {
  name: QUALITY_SCANNER_NAME,
  moduleId: '09',

  parse(rawOutput: string | object, ctx: AdapterContext): NormalizedFinding[] {
    try {
      const parsed = parseQualityDocument(rawOutput, ctx);
      const findings: NormalizedFinding[] = [];

      // --- circular dependencies (check quality_circular_deps)
      for (const cycle of parsed.cycles) {
        const shown = cycle.slice(0, CYCLE_FILES_IN_TEXT).map((f) => clean(f, MAX_FILE));
        const more = cycle.length > shown.length ? ` and ${cycle.length - shown.length} more` : '';
        const loop = [...shown, shown[0]!].join(' -> ');
        const typeOnly = 'Imports that exist only for TypeScript types may be included.';
        findings.push({
          ...base(),
          ruleId: 'quality.circular-dependency',
          title: 'Circular dependency between source files',
          description:
            `${cycle.length === 1 ? 'This file imports itself' : `${cycle.length} files import each other in a loop`}: ${loop}${more}. ` +
            'Loops like this can cause values to be undefined at start-up and make the code harder to change safely. ' +
            `This is a maintainability hint found by reading import statements, not a bug report. ${typeOnly}`,
          severity: 'low',
          file: cycle[0],
        });
      }

      // --- very large files and very complex functions (check quality_metrics)
      if (parsed.metrics) {
        let large = 0;
        for (const f of [...parsed.metrics.largeFiles].sort((a, b) => b.lines - a.lines || a.file.localeCompare(b.file))) {
          if (f.lines <= LARGE_FILE_LINES) continue;
          if (large++ >= MAX_LARGE_FILE_FINDINGS) break;
          findings.push({
            ...base(),
            ruleId: 'quality.large-file',
            title: 'Very large source file',
            description:
              `This file has ${f.lines} lines (the hint starts above ${LARGE_FILE_LINES}). Very large files are harder to read, review and test. ` +
              'This is a size measurement only; it does not mean the file contains a problem.',
            severity: 'info',
            file: f.file,
          });
        }
        let complex = 0;
        for (const f of [...parsed.complexWithLines].sort(
          (a, b) => b.complexity - a.complexity || a.file.localeCompare(b.file) || a.name.localeCompare(b.name),
        )) {
          if (f.complexity <= COMPLEX_FUNCTION_SCORE) continue;
          if (complex++ >= MAX_COMPLEX_FINDINGS) break;
          findings.push({
            ...base(),
            ruleId: 'quality.complex-function',
            title: 'Very complex function',
            description:
              `The function "${f.name}" has an estimated complexity of ${f.complexity} (the hint starts above ${COMPLEX_FUNCTION_SCORE}). ` +
              'The number is a rough count of decision points (if, loops, switch cases, catch, ternaries, && and ||). ' +
              'Functions with many branches are harder to understand and test. This is an estimate, not a bug report.',
            severity: 'low',
            file: f.file,
            line: f.line ?? undefined,
          });
        }
      }

      findings.sort(
        (a, b) =>
          (SEVERITY_RANK[a.severity as Severity] ?? 9) - (SEVERITY_RANK[b.severity as Severity] ?? 9) ||
          a.ruleId.localeCompare(b.ruleId) ||
          (a.file ?? '').localeCompare(b.file ?? '') ||
          (a.line ?? 0) - (b.line ?? 0),
      );
      return findings.slice(0, MAX_QUALITY_FINDINGS);
    } catch {
      return [];
    }
  },
};
