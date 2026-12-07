import { MAX_ARCH_EDGES_PER_DIAGRAM, MAX_ARCH_NODES_PER_DIAGRAM, MAX_QUALITY_LIST_ITEMS } from '@audit/shared';
import type {
  ArchitectureDiagramKind,
  ArchitectureEdgeDto,
  ArchitectureEdgeKind,
  ArchitectureGraphDto,
  ArchitectureNodeDto,
  ArchitectureNodeKind,
  CodeQualityDto,
} from '@audit/shared';

// Pure row -> DTO mapping. All text here comes from scanned repositories (hostile): it is passed through as data,
// never interpreted, and the database CHECKs already bound its shape. The mapper still re-validates shapes because
// code_metrics.metrics is free-form jsonb.

export interface NodeRow {
  node_key: string;
  label: string;
  kind: string;
  file_count: number | string;
}

export interface EdgeRow {
  from_key: string;
  to_key: string;
  kind: string;
  evidence: string;
  file_path: string | null;
  line: number | string | null;
  note: string | null;
}

const NODE_KINDS: readonly ArchitectureNodeKind[] = ['folder', 'module', 'package', 'external'];
const EDGE_KINDS: readonly ArchitectureEdgeKind[] = ['import', 'route', 'db', 'external', 'inferred'];

export function toNodeDto(r: NodeRow): ArchitectureNodeDto {
  return {
    id: r.node_key,
    label: r.label,
    // An unknown kind cannot occur (CHECK constraint); fall back to the most neutral one instead of throwing.
    kind: NODE_KINDS.includes(r.kind as ArchitectureNodeKind) ? (r.kind as ArchitectureNodeKind) : 'folder',
    fileCount: Number(r.file_count),
  };
}

export function toEdgeDto(r: EdgeRow): ArchitectureEdgeDto {
  const kind = EDGE_KINDS.includes(r.kind as ArchitectureEdgeKind) ? (r.kind as ArchitectureEdgeKind) : 'inferred';
  // Anything that is not exactly 'confirmed' is treated as inferred: an unproven edge is never promoted.
  const evidence = r.evidence === 'confirmed' && kind !== 'inferred' ? 'confirmed' : 'inferred';
  return {
    from: r.from_key,
    to: r.to_key,
    kind,
    evidence,
    file: r.file_path,
    line: r.line === null ? null : Number(r.line),
    note: r.note,
  };
}

/**
 * Builds the public graph. `nodeRows`/`edgeRows` may contain one extra row beyond the cap (the service reads cap+1 to
 * detect that more data exists); the extra row is dropped here and sets `truncated`.
 * Edges whose endpoint was cut off are dropped so the client never receives dangling references.
 */
export function toGraphDto(
  auditId: string,
  diagram: ArchitectureDiagramKind,
  nodeRows: NodeRow[],
  edgeRows: EdgeRow[],
  workerTruncated = false,
): ArchitectureGraphDto {
  const overNodes = nodeRows.length > MAX_ARCH_NODES_PER_DIAGRAM;
  const overEdges = edgeRows.length > MAX_ARCH_EDGES_PER_DIAGRAM;
  const nodes = nodeRows.slice(0, MAX_ARCH_NODES_PER_DIAGRAM).map(toNodeDto);
  const ids = new Set(nodes.map((n) => n.id));
  const edges = edgeRows
    .slice(0, MAX_ARCH_EDGES_PER_DIAGRAM)
    .map(toEdgeDto)
    .filter((e) => ids.has(e.from) && ids.has(e.to));
  return { auditId, diagram, nodes, edges, truncated: workerTruncated || overNodes || overEdges };
}

const isStr = (v: unknown): v is string => typeof v === 'string';
const isNonNegInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/**
 * Defensive read of the stored metrics jsonb: wrong-shaped entries are dropped, lists are capped again.
 * `duplicateBlocks` is never emitted (not measured in Phase 2).
 */
export function toQualityDto(auditId: string, metrics: unknown, truncated: boolean): CodeQualityDto {
  const m = isObj(metrics) ? metrics : {};
  const cap = MAX_QUALITY_LIST_ITEMS;
  return {
    auditId,
    metrics: {
      filesAnalysed: isNonNegInt(m.filesAnalysed) ? m.filesAnalysed : 0,
      largeFiles: arr(m.largeFiles)
        .filter((x): x is { file: string; lines: number } => isObj(x) && isStr(x.file) && isNonNegInt(x.lines))
        .slice(0, cap)
        .map((x) => ({ file: x.file, lines: x.lines })),
      complexFunctions: arr(m.complexFunctions)
        .filter(
          (x): x is { file: string; name: string; complexity: number } =>
            isObj(x) && isStr(x.file) && isStr(x.name) && isNonNegInt(x.complexity),
        )
        .slice(0, cap)
        .map((x) => ({ file: x.file, name: x.name, complexity: x.complexity })),
      circularDependencies: arr(m.circularDependencies)
        .filter((c): c is string[] => Array.isArray(c) && c.length >= 2 && c.every(isStr))
        .slice(0, 200)
        .map((c) => c.slice(0, 50)),
      orphanModules: arr(m.orphanModules).filter(isStr).slice(0, 1000),
    },
    truncated,
  };
}
