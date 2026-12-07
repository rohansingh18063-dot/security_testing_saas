import { parseJsonInput, toRelativePath } from './paths.js';

/**
 * Builds the module 10 (Architecture) diagrams from /out/architecture.json, which
 * workers/scanners/quality/assemble.mjs derives from dependency-cruiser's JSON plus the import
 * line numbers found by metrics.mjs. Pure: no I/O, never throws.
 *
 * Evidence rules (docs: solid = confirmed, dashed = inferred):
 *  - 'confirmed' edge: dependency-cruiser resolved a real import/require between two files (or from a
 *    file to an npm package). file/line point at the import statement; line is null when the line
 *    lookup found nothing (the edge is still real, only the line is unknown).
 *  - 'inferred' edge: a heuristic from folder names only (e.g. controllers -> services). It is
 *    never merged with confirmed edges and carries a note saying so.
 * Imports that could not be resolved, Node built-ins and dynamic/computed imports are NOT drawn.
 * So the graph shows what was found, not everything that exists.
 *
 * Type shapes below are local and structurally identical to ArchitectureNodeDto/ArchitectureEdgeDto
 * in packages/shared/src/architecture-api.ts (contract 4); the runner adds auditId.
 */

export const ARCH_MAX_NODES = 2000;
export const ARCH_MAX_EDGES = 10000;
/** Folder diagram: deeper folders are folded into their ancestor at this depth. */
export const FOLDER_DEPTH = 3;
/** System diagram: at most this many external packages are drawn (most used first). */
export const MAX_EXTERNAL_NODES = 300;
const MAX_LABEL = 80;
const MAX_PATH = 500;

export type ArchDiagram = 'folders' | 'modules' | 'system';
export interface ArchNode {
  id: string;
  label: string;
  kind: 'folder' | 'module' | 'package' | 'external';
  fileCount: number;
}
export interface ArchEdge {
  from: string;
  to: string;
  kind: 'import' | 'route' | 'db' | 'external' | 'inferred';
  evidence: 'confirmed' | 'inferred';
  file: string | null;
  line: number | null;
  note: string | null;
}
export interface ArchGraphPart {
  diagram: ArchDiagram;
  nodes: ArchNode[];
  edges: ArchEdge[];
  truncated: boolean;
}
export interface ParsedArchitecture {
  /** false when dependency-cruiser did not produce usable output: the runner must say "not assessed". */
  assessed: boolean;
  folders: ArchGraphPart;
  modules: ArchGraphPart;
  system: ArchGraphPart;
}
export interface ParseArchitectureOptions {
  /** Directory that was scanned; default '/scan'. */
  targetRoot?: string;
  /** Add dashed folder-name edges (default true). */
  inferLayers?: boolean;
}

interface DepcruiseDependency {
  resolved?: unknown;
  module?: unknown;
  dependencyTypes?: unknown;
  couldNotResolve?: unknown;
  coreModule?: unknown;
}
interface DepcruiseModule {
  source?: unknown;
  dependencies?: unknown;
}

// eslint-disable-next-line no-control-regex
const CONTROL_ANY = /[\u0000-\u001f\u007f]/;

function emptyPart(diagram: ArchDiagram): ArchGraphPart {
  return { diagram, nodes: [], edges: [], truncated: false };
}

/**
 * True for an absolute path that is not under the scanned root. toRelativePath would strip its
 * leading slash and make it look like a file inside the repo, so it is rejected up front.
 */
function isOutsideAbsolute(p: string, root: string): boolean {
  const n = p.replace(/\\/g, '/');
  if (!n.startsWith('/') && !/^[a-zA-Z]:\//.test(n)) return false;
  const r = root.replace(/\\/g, '/').replace(/\/+$/, '');
  return !n.toLowerCase().startsWith(r.toLowerCase() + '/');
}

/** Relative, forward-slash path or null (absolute leftovers, '..', control characters, node_modules are dropped). */
function safePath(p: unknown, root: string): string | null {
  if (typeof p !== 'string' || p === '') return null;
  if (isOutsideAbsolute(p, root)) return null;
  const rel = toRelativePath(p, root);
  if (rel === '' || rel.length > MAX_PATH || rel.startsWith('/') || /^[a-zA-Z]:/.test(rel)) return null;
  if (CONTROL_ANY.test(rel)) return null;
  const segs = rel.split('/');
  if (segs.includes('..') || segs.includes('node_modules')) return null;
  // 'ext:<package>' is the id scheme of external nodes in the system diagram; a hostile top-level
  // folder named like that must not be able to collide with one.
  if (segs[0]!.startsWith('ext:')) return null;
  return rel;
}

function label(s: string): string {
  const t = s.replace(/[\u0000-\u001f\u007f]/g, ' ');
  return t.length <= MAX_LABEL ? t : t.slice(0, MAX_LABEL - 1) + '…';
}

/** npm package name from an import specifier ("@a/b/c" -> "@a/b", "lodash/fp" -> "lodash"), or null. */
function packageName(spec: unknown): string | null {
  if (typeof spec !== 'string' || spec === '' || spec.startsWith('.') || spec.startsWith('/')) return null;
  const s = spec.replace(/^node:/, '');
  const parts = s.split('/');
  const name = s.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]!;
  return /^(@[A-Za-z0-9._~-]+\/)?[A-Za-z0-9._~-]+$/.test(name ?? '') ? name! : null;
}

function dirOf(file: string): string {
  const i = file.lastIndexOf('/');
  return i < 0 ? '.' : file.slice(0, i);
}
function folderAtDepth(file: string, depth: number): string {
  const d = dirOf(file);
  if (d === '.') return '.';
  return d.split('/').slice(0, depth).join('/');
}
function folderLabel(id: string): string {
  if (id === '.') return '(root)';
  const i = id.lastIndexOf('/');
  return label(i < 0 ? id : id.slice(i + 1));
}

function lineFor(lines: unknown, file: string, spec: unknown): number | null {
  if (typeof spec !== 'string' || lines === null || typeof lines !== 'object') return null;
  const perFile = (lines as Record<string, unknown>)[file];
  if (perFile === null || typeof perFile !== 'object' || !Object.prototype.hasOwnProperty.call(perFile, spec)) return null;
  const v = (perFile as Record<string, unknown>)[spec];
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 ? v : null;
}

interface FileInfo {
  path: string;
  /** Resolved local imports (deduplicated per target file). */
  local: { to: string; line: number | null }[];
  /** npm packages imported, deduplicated per package. */
  external: { pkg: string; spec: string; line: number | null }[];
}

interface AggEdge {
  from: string;
  to: string;
  kind: ArchEdge['kind'];
  file: string;
  line: number | null;
  count: number;
}

/** Aggregate edges per (from,to), keeping the first occurrence (files are visited in sorted order). */
function addAgg(map: Map<string, AggEdge>, from: string, to: string, kind: ArchEdge['kind'], file: string, line: number | null) {
  const key = `${from}\0${to}\0${kind}`;
  const e = map.get(key);
  if (e) e.count++;
  else map.set(key, { from, to, kind, file, line, count: 1 });
}

function toEdges(map: Map<string, AggEdge>, noun: string): ArchEdge[] {
  return [...map.values()]
    .sort((a, b) => b.count - a.count || a.from.localeCompare(b.from) || a.to.localeCompare(b.to))
    .map((e) => ({
      from: e.from,
      to: e.to,
      kind: e.kind,
      evidence: 'confirmed' as const,
      file: e.file,
      line: e.line,
      note: e.count > 1 ? `${e.count} ${noun}` : null,
    }));
}

/** Enforce node/edge caps; edges whose end was dropped are removed. Sets truncated when anything was cut. */
function finish(diagram: ArchDiagram, nodes: ArchNode[], edges: ArchEdge[], alreadyTruncated: boolean): ArchGraphPart {
  let truncated = alreadyTruncated;
  let keptNodes = nodes;
  if (nodes.length > ARCH_MAX_NODES) {
    keptNodes = nodes.slice(0, ARCH_MAX_NODES);
    truncated = true;
  }
  const ids = new Set(keptNodes.map((n) => n.id));
  let keptEdges = edges.filter((e) => ids.has(e.from) && ids.has(e.to));
  if (keptEdges.length < edges.length) truncated = true;
  if (keptEdges.length > ARCH_MAX_EDGES) {
    keptEdges = keptEdges.slice(0, ARCH_MAX_EDGES);
    truncated = true;
  }
  return { diagram, nodes: keptNodes, edges: keptEdges, truncated };
}

// Folder-name layer hints for the inferred (dashed) edges. Names only; no claim about real imports.
const WEB_DIRS = new Set(['routes', 'controllers', 'handlers', 'api', 'pages']);
const SERVICE_DIRS = new Set(['services', 'service', 'usecases']);
const DATA_DIRS = new Set(['repositories', 'repository', 'models', 'db', 'dao', 'entities']);

function load(rawOutput: string | object): Record<string, unknown> | null {
  try {
    if (typeof rawOutput === 'string' && rawOutput.trim() === '') return null;
    const d = parseJsonInput(rawOutput, 'architecture');
    return d !== null && typeof d === 'object' && !Array.isArray(d) ? (d as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Parse architecture.json into the three diagrams. Never throws. */
export function parseArchitecture(rawOutput: string | object, options: ParseArchitectureOptions = {}): ParsedArchitecture {
  const none: ParsedArchitecture = {
    assessed: false,
    folders: emptyPart('folders'),
    modules: emptyPart('modules'),
    system: emptyPart('system'),
  };
  try {
    const doc = load(rawOutput);
    if (!doc) return none;
    const status = doc.status as { depcruise?: unknown } | undefined;
    const cruise = doc.cruise as { modules?: unknown } | undefined;
    if (status?.depcruise !== 'ok' || !cruise || !Array.isArray(cruise.modules)) return none;

    const root = options.targetRoot ?? '/scan';
    const inferLayers = options.inferLayers !== false;
    const importLines = doc.importLines;

    // ---- 1. normalise modules into FileInfo, sorted by path for deterministic output
    const byPath = new Map<string, FileInfo>();
    for (const m of cruise.modules as DepcruiseModule[]) {
      if (!m || typeof m !== 'object') continue;
      const src = safePath(m.source, root);
      if (!src || byPath.has(src)) continue;
      byPath.set(src, { path: src, local: [], external: [] });
    }
    for (const m of cruise.modules as DepcruiseModule[]) {
      if (!m || typeof m !== 'object') continue;
      const src = safePath(m.source, root);
      const info = src ? byPath.get(src) : undefined;
      if (!src || !info || !Array.isArray(m.dependencies)) continue;
      const seenLocal = new Set<string>();
      const seenPkg = new Set<string>();
      for (const d of m.dependencies as DepcruiseDependency[]) {
        if (!d || typeof d !== 'object') continue;
        if (d.couldNotResolve === true || d.coreModule === true) continue; // not a confirmed edge
        const types = Array.isArray(d.dependencyTypes) ? d.dependencyTypes.filter((t): t is string => typeof t === 'string') : [];
        if (types.includes('core')) continue;
        const resolved = typeof d.resolved === 'string' ? d.resolved : '';
        const isNpm = types.some((t) => t.startsWith('npm')) || /(^|[\\/])node_modules[\\/]/.test(resolved);
        if (isNpm) {
          const pkg = packageName(d.module);
          if (pkg && !seenPkg.has(pkg)) {
            seenPkg.add(pkg);
            info.external.push({ pkg, spec: String(d.module), line: lineFor(importLines, src, d.module) });
          }
          continue;
        }
        const to = safePath(resolved, root);
        if (!to || to === src || seenLocal.has(to) || !byPath.has(to)) continue;
        seenLocal.add(to);
        info.local.push({ to, line: lineFor(importLines, src, d.module) });
      }
    }
    const files = [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path));

    // ---- 2. folders diagram
    const folderCount = new Map<string, number>();
    for (const f of files) {
      const id = folderAtDepth(f.path, FOLDER_DEPTH);
      folderCount.set(id, (folderCount.get(id) ?? 0) + 1);
    }
    const folderEdges = new Map<string, AggEdge>();
    for (const f of files) {
      const from = folderAtDepth(f.path, FOLDER_DEPTH);
      for (const l of f.local) {
        const to = folderAtDepth(l.to, FOLDER_DEPTH);
        if (to !== from) addAgg(folderEdges, from, to, 'import', f.path, l.line);
      }
    }
    const folderEdgeList = toEdges(folderEdges, 'imports');
    if (inferLayers) {
      const have = new Set(folderEdgeList.map((e) => `${e.from}\0${e.to}`));
      const ids = [...folderCount.keys()].filter((i) => i !== '.');
      const layerOf = (id: string): number => {
        const name = id.slice(id.lastIndexOf('/') + 1).toLowerCase();
        return WEB_DIRS.has(name) ? 0 : SERVICE_DIRS.has(name) ? 1 : DATA_DIRS.has(name) ? 2 : -1;
      };
      for (const a of ids.sort()) {
        for (const b of ids) {
          // Only siblings (same parent), one layer apart, and only when no real import links them either way.
          if (a === b || dirOf(a) !== dirOf(b)) continue;
          const la = layerOf(a);
          const lb = layerOf(b);
          if (la < 0 || lb !== la + 1) continue;
          if (have.has(`${a}\0${b}`) || have.has(`${b}\0${a}`)) continue;
          folderEdgeList.push({
            from: a,
            to: b,
            kind: 'inferred',
            evidence: 'inferred',
            file: null,
            line: null,
            note: 'Inferred from folder names only. No import between these folders was found.',
          });
        }
      }
    }
    const folderNodes: ArchNode[] = [...folderCount.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([id, n]) => ({ id, label: folderLabel(id), kind: 'folder' as const, fileCount: n }));

    // ---- 3. modules diagram (one node per file; busiest files first when over the cap)
    const degree = new Map<string, number>();
    const moduleEdges: ArchEdge[] = [];
    for (const f of files) {
      for (const l of f.local) {
        degree.set(f.path, (degree.get(f.path) ?? 0) + 1);
        degree.set(l.to, (degree.get(l.to) ?? 0) + 1);
        moduleEdges.push({
          from: f.path,
          to: l.to,
          kind: 'import',
          evidence: 'confirmed',
          file: f.path,
          line: l.line,
          note: null,
        });
      }
    }
    const moduleNodes: ArchNode[] = files
      .map((f) => ({ id: f.path, label: label(f.path.slice(f.path.lastIndexOf('/') + 1)), kind: 'module' as const, fileCount: 1 }))
      .sort((a, b) => (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0) || a.id.localeCompare(b.id));

    // ---- 4. system diagram: top-level folders and the npm packages they import
    const topCount = new Map<string, number>();
    const topEdges = new Map<string, AggEdge>();
    const pkgUse = new Map<string, number>();
    const topOf = (p: string) => folderAtDepth(p, 1);
    for (const f of files) {
      const from = topOf(f.path);
      topCount.set(from, (topCount.get(from) ?? 0) + 1);
      for (const l of f.local) {
        const to = topOf(l.to);
        if (to !== from) addAgg(topEdges, from, to, 'import', f.path, l.line);
      }
      for (const e of f.external) {
        addAgg(topEdges, from, `ext:${e.pkg}`, 'external', f.path, e.line);
        pkgUse.set(e.pkg, (pkgUse.get(e.pkg) ?? 0) + 1);
      }
    }
    const topPkgs = [...pkgUse.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const droppedPkgs = topPkgs.length > MAX_EXTERNAL_NODES;
    const keptPkgs = new Set(topPkgs.slice(0, MAX_EXTERNAL_NODES).map(([p]) => p));
    const systemNodes: ArchNode[] = [
      ...[...topCount.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([id, n]) => ({ id, label: folderLabel(id), kind: 'folder' as const, fileCount: n })),
      ...[...keptPkgs].sort().map((p) => ({ id: `ext:${p}`, label: label(p), kind: 'external' as const, fileCount: 0 })),
    ];
    const systemEdgeList = toEdges(topEdges, 'imports').filter((e) => e.kind !== 'external' || keptPkgs.has(e.to.slice(4)));

    return {
      assessed: true,
      folders: finish('folders', folderNodes, folderEdgeList, doc.truncated === true),
      modules: finish('modules', moduleNodes, moduleEdges, doc.truncated === true),
      system: finish('system', systemNodes, systemEdgeList, doc.truncated === true || droppedPkgs),
    };
  } catch {
    return none;
  }
}
