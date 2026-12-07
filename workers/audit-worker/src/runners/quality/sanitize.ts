import type { ArchitectureEdgeDto, ArchitectureNodeDto } from '@audit/shared';
import type { DiagramParts, QualityParts } from './types.js';

/**
 * Defensive normalisation of what the scanner parsers return, before anything is posted.
 * The scanner output is derived from an untrusted repository (file names, identifiers), so every
 * string is length-capped and stripped of control characters, paths are checked, and the caps the
 * API enforces (ArchitectureIngestRequestSchema / QualityIngestRequestSchema in packages/shared
 * architecture-api.ts) are applied here with an honest `truncated` flag instead of letting the whole
 * request be rejected.
 */

export const MAX_NODES = 2000;
export const MAX_EDGES = 10_000;
export const MAX_LARGE_FILES = 500;
export const MAX_COMPLEX_FUNCTIONS = 500;
export const MAX_CYCLES = 200;
export const MAX_CYCLE_LENGTH = 50;
export const MAX_ORPHANS = 1000;

const MAX_ID = 500;
const MAX_LABEL = 300;
const MAX_NAME = 300;
const MAX_NOTE = 300;
const MAX_PATH = 1024;
const MAX_LINE = 10_000_000;
const MAX_COUNT = 10_000_000;

const NODE_KINDS = new Set(['folder', 'module', 'package', 'external']);
const EDGE_KINDS = new Set(['import', 'route', 'db', 'external', 'inferred']);

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]+/g;

/** Strips control characters (also newlines) and caps the length. */
export function cleanText(s: unknown, max: number): string {
  const t = typeof s === 'string' ? s.replace(CONTROL, ' ').trim() : '';
  return t.length > max ? t.slice(0, max) : t;
}

/**
 * Relative, forward-slash path or null. A leading '/scan/' (the container mount point) is removed.
 * Absolute paths, '..' segments, drive letters and control characters are rejected, never "repaired".
 */
export function safeRelPath(p: unknown): string | null {
  if (typeof p !== 'string' || p.length === 0 || p.length > MAX_PATH) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(p)) return null;
  let s = p.replaceAll('\\', '/');
  if (s.startsWith('/scan/')) s = s.slice('/scan/'.length);
  if (s.startsWith('/') || /^[A-Za-z]:/.test(s)) return null;
  if (s.split('/').includes('..')) return null;
  s = s.replace(/^(\.\/)+/, '');
  return s.length > 0 ? s : null;
}

const nonNegInt = (n: unknown): number | null =>
  typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.min(Math.floor(n), MAX_COUNT * 10) : null;

export function sanitizeMetrics(input: QualityParts): QualityParts {
  const m = input.metrics;
  let truncated = input.truncated === true;

  const largeFiles: { file: string; lines: number }[] = [];
  for (const x of m.largeFiles ?? []) {
    const file = safeRelPath(x?.file);
    const lines = nonNegInt(x?.lines);
    if (file && lines !== null) largeFiles.push({ file, lines });
  }
  largeFiles.sort((a, b) => b.lines - a.lines || a.file.localeCompare(b.file));

  const complexFunctions: { file: string; name: string; complexity: number }[] = [];
  for (const x of m.complexFunctions ?? []) {
    const file = safeRelPath(x?.file);
    const complexity = nonNegInt(x?.complexity);
    // The API schema requires complexity >= 1.
    if (file && complexity !== null && complexity >= 1) {
      complexFunctions.push({ file, name: cleanText(x.name, MAX_NAME) || '(anonymous)', complexity });
    }
  }
  complexFunctions.sort(
    (a, b) => b.complexity - a.complexity || a.file.localeCompare(b.file) || a.name.localeCompare(b.name),
  );

  const cycles: string[][] = [];
  for (const c of m.circularDependencies ?? []) {
    if (!Array.isArray(c)) continue;
    const members = c.map(safeRelPath);
    if (members.length < 2 || !members.every((x): x is string => x !== null)) continue;
    // A cycle that cannot be stated in full (unusable member, or longer than the cap) is dropped whole:
    // a shortened cycle would be a false statement. Longer-than-cap drops mark the result as truncated.
    if (members.length > MAX_CYCLE_LENGTH) {
      truncated = true;
      continue;
    }
    cycles.push(members);
  }
  if (cycles.length > MAX_CYCLES) truncated = true;

  const orphans = [...new Set((m.orphanModules ?? []).map(safeRelPath).filter((x): x is string => x !== null))].sort();

  if (largeFiles.length > MAX_LARGE_FILES || complexFunctions.length > MAX_COMPLEX_FUNCTIONS || orphans.length > MAX_ORPHANS) {
    truncated = true;
  }

  return {
    truncated,
    metrics: {
      filesAnalysed: nonNegInt(m.filesAnalysed) ?? 0,
      largeFiles: largeFiles.slice(0, MAX_LARGE_FILES),
      complexFunctions: complexFunctions.slice(0, MAX_COMPLEX_FUNCTIONS),
      circularDependencies: cycles.slice(0, MAX_CYCLES),
      orphanModules: orphans.slice(0, MAX_ORPHANS),
    },
  };
}

export function sanitizeGraph(input: DiagramParts): DiagramParts {
  let truncated = input.truncated === true;

  const byId = new Map<string, ArchitectureNodeDto>();
  for (const n of input.nodes ?? []) {
    const id = cleanText(n?.id, MAX_ID);
    if (!id || byId.has(id) || !NODE_KINDS.has(n.kind)) continue;
    byId.set(id, {
      id,
      label: cleanText(n.label, MAX_LABEL) || id.slice(0, MAX_LABEL),
      kind: n.kind,
      fileCount: Math.min(nonNegInt(n.fileCount) ?? 0, MAX_COUNT),
    });
  }
  let nodes = [...byId.values()];
  if (nodes.length > MAX_NODES) {
    // Keep the biggest nodes (deterministic) so the overview stays meaningful.
    nodes.sort((a, b) => b.fileCount - a.fileCount || a.id.localeCompare(b.id));
    nodes = nodes.slice(0, MAX_NODES);
    truncated = true;
  }
  const keep = new Set(nodes.map((n) => n.id));

  const seen = new Set<string>();
  let edges: ArchitectureEdgeDto[] = [];
  for (const e of input.edges ?? []) {
    const from = cleanText(e?.from, MAX_ID);
    const to = cleanText(e?.to, MAX_ID);
    if (!keep.has(from) || !keep.has(to) || !EDGE_KINDS.has(e.kind)) continue; // dangling or unknown: dropped
    const file = e.file == null ? null : safeRelPath(e.file);
    const rawLine = nonNegInt(e.line);
    const line = rawLine !== null && rawLine >= 1 && rawLine <= MAX_LINE ? rawLine : null;
    // "Confirmed" must be backed by file:line evidence and can never be kind 'inferred' (a database CHECK
    // enforces the same). Anything else is downgraded to 'inferred' instead of being dropped or overclaimed.
    const confirmed = e.evidence === 'confirmed' && e.kind !== 'inferred' && file !== null && line !== null;
    const key = `${from}\u0000${to}\u0000${e.kind}\u0000${confirmed ? 'c' : 'i'}\u0000${file ?? ''}\u0000${line ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    edges.push({
      from,
      to,
      kind: e.kind,
      evidence: confirmed ? 'confirmed' : 'inferred',
      file,
      line,
      note: e.note == null ? null : cleanText(e.note, MAX_NOTE) || null,
    });
  }
  if (edges.length > MAX_EDGES) {
    // Confirmed edges survive first; the stable order of the scanner is kept otherwise.
    edges = edges
      .map((edge, i) => ({ edge, i }))
      .sort((a, b) => Number(b.edge.evidence === 'confirmed') - Number(a.edge.evidence === 'confirmed') || a.i - b.i)
      .slice(0, MAX_EDGES)
      .sort((a, b) => a.i - b.i)
      .map((x) => x.edge);
    truncated = true;
  }
  return { nodes, edges, truncated };
}
