// Architecture + code quality API contract (Phase 2, workstream B; modules 10 and 09).
// Everything here describes data derived from scanned (untrusted) repositories: file names, folder names and
// package names are attacker-controlled. Rules:
//  - every string is length-capped, paths are checked to be relative, error messages never echo the value;
//  - buildMermaid never interpolates raw repo text into diagram syntax (see sanitizeMermaidLabel).

import { z } from 'zod';

export const MAX_ARCH_NODES_PER_DIAGRAM = 2000;
export const MAX_ARCH_EDGES_PER_DIAGRAM = 10000;
export const MAX_QUALITY_LIST_ITEMS = 500;

// ---- Public DTOs (GET /v1/audits/:id/architecture, /v1/audits/:id/quality) ----

export type ArchitectureDiagramKind = 'folders' | 'modules' | 'system';
export type ArchitectureNodeKind = 'folder' | 'module' | 'package' | 'external';
export type ArchitectureEdgeKind = 'import' | 'route' | 'db' | 'external' | 'inferred';
export type ArchitectureEvidence = 'confirmed' | 'inferred';

export interface ArchitectureEdgeDto {
  from: string;
  to: string;
  kind: ArchitectureEdgeKind;
  /** 'confirmed' = backed by file:line of a real statement; 'inferred' = heuristic (always drawn dashed). */
  evidence: ArchitectureEvidence;
  file: string | null;
  line: number | null;
  note: string | null;
}

export interface ArchitectureNodeDto {
  id: string;
  label: string;
  kind: ArchitectureNodeKind;
  fileCount: number;
}

export interface ArchitectureGraphDto {
  auditId: string;
  diagram: ArchitectureDiagramKind;
  nodes: ArchitectureNodeDto[];
  edges: ArchitectureEdgeDto[];
  truncated: boolean;
}

export interface CodeQualityDto {
  auditId: string;
  metrics: {
    filesAnalysed: number;
    largeFiles: { file: string; lines: number }[];
    complexFunctions: { file: string; name: string; complexity: number }[];
    circularDependencies: string[][];
    orphanModules: string[];
    duplicateBlocks?: never;
  };
  truncated: boolean;
}

// ---- Worker ingest requests (internal endpoints, token scope 'audit') ----

/** Relative path inside the scanned workspace: forward slashes, no '..', no leading '/', no drive letter. */
const RelPathSchema = z
  .string()
  .min(1)
  .max(1024)
  .refine((p) => !p.startsWith('/') && !p.includes('\\') && !p.includes('\0') && !/^[A-Za-z]:/.test(p), {
    message: 'path must be relative',
  })
  .refine((p) => !p.split('/').includes('..'), { message: 'path must not contain ..' });

export const ArchitectureDiagramKindSchema = z.enum(['folders', 'modules', 'system']);
// Control characters (NUL included: PostgreSQL text/jsonb cannot store U+0000) are rejected in every repo-derived string.
const NO_CONTROL = /^[^\u0000-\u001f\u007f]*$/;
const NodeKeySchema = z.string().min(1).max(512).regex(NO_CONTROL);

export const ArchitectureNodeSchema = z
  .object({
    id: NodeKeySchema,
    label: z.string().min(1).max(300).regex(NO_CONTROL),
    kind: z.enum(['folder', 'module', 'package', 'external']),
    fileCount: z.number().int().min(0).max(10_000_000),
  })
  .strict();

export const ArchitectureEdgeSchema = z
  .object({
    from: NodeKeySchema,
    to: NodeKeySchema,
    kind: z.enum(['import', 'route', 'db', 'external', 'inferred']),
    evidence: z.enum(['confirmed', 'inferred']),
    file: RelPathSchema.nullable(),
    line: z.number().int().min(1).max(10_000_000).nullable(),
    note: z.string().max(300).regex(NO_CONTROL).nullable(),
  })
  .strict()
  // A confirmed edge must point at the statement that proves it; otherwise it would be an unproven claim.
  .refine((e) => e.evidence !== 'confirmed' || (e.file !== null && e.line !== null), {
    message: 'confirmed edges need file and line',
  });

const DiagramSetSchema = z
  .object({
    diagram: ArchitectureDiagramKindSchema,
    nodes: z.array(ArchitectureNodeSchema).max(MAX_ARCH_NODES_PER_DIAGRAM),
    edges: z.array(ArchitectureEdgeSchema).max(MAX_ARCH_EDGES_PER_DIAGRAM),
    /** The worker hit a cap and dropped nodes/edges. Shown honestly in the UI. */
    truncated: z.boolean(),
  })
  .strict()
  .superRefine((d, ctx) => {
    const ids = new Set<string>();
    for (const n of d.nodes) {
      if (ids.has(n.id)) ctx.addIssue({ code: 'custom', message: 'duplicate node id' });
      ids.add(n.id);
    }
    for (const e of d.edges) {
      if (!ids.has(e.from) || !ids.has(e.to)) {
        ctx.addIssue({ code: 'custom', message: 'edge endpoint is not a node of this diagram' });
        break;
      }
    }
  });

/** POST /v1/internal/audits/:id/architecture. One entry per diagram; at most one entry per diagram kind. */
export const ArchitectureIngestRequestSchema = z
  .object({
    moduleId: z.literal('10'),
    scanner: z.string().min(1).max(100),
    scannerVersion: z.string().min(1).max(100),
    diagrams: z
      .array(DiagramSetSchema)
      .max(3)
      .refine((a) => new Set(a.map((d) => d.diagram)).size === a.length, { message: 'duplicate diagram' }),
  })
  .strict();
export type ArchitectureIngestRequest = z.infer<typeof ArchitectureIngestRequestSchema>;

const ListCap = MAX_QUALITY_LIST_ITEMS;

/** POST /v1/internal/audits/:id/quality. duplicateBlocks is deliberately not accepted (not measured in Phase 2). */
export const QualityIngestRequestSchema = z
  .object({
    moduleId: z.literal('09'),
    scanner: z.string().min(1).max(100),
    scannerVersion: z.string().min(1).max(100),
    metrics: z
      .object({
        filesAnalysed: z.number().int().min(0).max(10_000_000),
        largeFiles: z
          .array(z.object({ file: RelPathSchema, lines: z.number().int().min(0).max(100_000_000) }).strict())
          .max(ListCap),
        complexFunctions: z
          .array(
            z
              .object({
                file: RelPathSchema,
                name: z.string().min(1).max(300).regex(NO_CONTROL),
                complexity: z.number().int().min(1).max(100_000),
              })
              .strict(),
          )
          .max(ListCap),
        circularDependencies: z.array(z.array(RelPathSchema).min(2).max(50)).max(200),
        orphanModules: z.array(RelPathSchema).max(1000),
      })
      .strict(),
    truncated: z.boolean(),
  })
  .strict();
export type QualityIngestRequest = z.infer<typeof QualityIngestRequestSchema>;

// ---- Mermaid rendering (pure) ----

export interface BuildMermaidOptions {
  /** Drop every edge that is not 'confirmed' (and every kind 'inferred'). */
  evidenceOnly?: boolean;
  /** Maximum nodes drawn (default 300). Larger graphs keep the nodes with most files and say so in the diagram. */
  maxNodes?: number;
}

export const DEFAULT_MERMAID_MAX_NODES = 300;
const MAX_LABEL_CODEPOINTS = 60;

/**
 * Turns hostile text into a label that cannot alter Mermaid syntax. Allow-list approach:
 * after NFKC normalisation (which folds look-alike full-width quotes/brackets to ASCII so they are caught)
 * only letters, digits, space and . _ / @ - survive; everything else (quotes, brackets, # entity starts, ; | < > ` ( ) { }
 * backslash, control characters, newlines, bidi controls) becomes a space. Runs of '-' are collapsed so the
 * label can never contain an arrow token. The result is always placed inside double quotes by buildMermaid.
 */
export function sanitizeMermaidLabel(raw: string, maxCodePoints: number = MAX_LABEL_CODEPOINTS): string {
  let s = String(raw).normalize('NFKC').replace(/[^\p{L}\p{N} ._/@-]/gu, ' ');
  s = s.replace(/-{2,}/g, '-').replace(/\s+/g, ' ').trim();
  const cps = Array.from(s);
  if (cps.length > maxCodePoints) s = cps.slice(0, maxCodePoints).join('').trimEnd() + '...';
  return s === '' ? 'unnamed' : s;
}

const CLASS_BY_KIND: Record<ArchitectureNodeKind, string> = {
  folder: 'kFolder',
  module: 'kModule',
  package: 'kPackage',
  external: 'kExternal',
};
// Fixed text only: edge labels are chosen from this table, never taken from the graph data.
const EDGE_LABEL: Record<ArchitectureEdgeKind, string> = {
  import: 'import',
  route: 'route',
  db: 'db',
  external: 'external',
  inferred: 'inferred',
};

const isInferred = (e: ArchitectureEdgeDto): boolean => e.evidence !== 'confirmed' || e.kind === 'inferred';

/**
 * Builds Mermaid flowchart text. Pure and deterministic: the same graph content gives byte-identical output
 * regardless of input array order. Node ids are generated (n1, n2, ...) in a stable sorted order, so no repo
 * text ever appears in syntax position. Solid arrow = confirmed, dashed arrow = inferred.
 * Pastel node colours only (no dark fills), per the product's theme rules.
 */
export function buildMermaid(graph: ArchitectureGraphDto, opts: BuildMermaidOptions = {}): string {
  const maxNodes = Math.max(1, Math.floor(opts.maxNodes ?? DEFAULT_MERMAID_MAX_NODES));
  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

  // Keep the biggest nodes when over the cap; ties broken by id so the choice is deterministic.
  const sorted = [...graph.nodes].sort((a, b) => b.fileCount - a.fileCount || cmp(a.id, b.id));
  const kept = sorted.slice(0, maxNodes).sort((a, b) => cmp(a.id, b.id));
  const omitted = graph.nodes.length - kept.length;

  const idOf = new Map<string, string>();
  kept.forEach((n, i) => idOf.set(n.id, `n${i + 1}`));

  const lines: string[] = ['flowchart LR'];
  for (const n of kept) {
    lines.push(`  ${idOf.get(n.id)}["${sanitizeMermaidLabel(n.label)}"]`);
  }
  for (const n of kept) {
    lines.push(`  class ${idOf.get(n.id)} ${CLASS_BY_KIND[n.kind] ?? 'kFolder'}`);
  }

  let droppedEdges = 0;
  const edges = graph.edges
    .filter((e) => !(opts.evidenceOnly && isInferred(e)))
    .filter((e) => {
      const ok = idOf.has(e.from) && idOf.has(e.to);
      if (!ok) droppedEdges++;
      return ok;
    })
    .map((e) => ({ e, a: idOf.get(e.from) as string, b: idOf.get(e.to) as string }))
    .sort(
      (x, y) =>
        cmp(x.e.from, y.e.from) ||
        cmp(x.e.to, y.e.to) ||
        cmp(x.e.kind, y.e.kind) ||
        cmp(x.e.evidence, y.e.evidence) ||
        cmp(x.e.file ?? '', y.e.file ?? '') ||
        (x.e.line ?? 0) - (y.e.line ?? 0),
    );
  for (const { e, a, b } of edges) {
    const arrow = isInferred(e) ? '-.->' : '-->';
    lines.push(`  ${a} ${arrow}|${EDGE_LABEL[e.kind] ?? 'inferred'}| ${b}`);
  }

  if (omitted > 0 || graph.truncated) {
    // Visible marker inside the diagram plus a comment; fixed text, numbers only.
    const note = omitted > 0 ? `${omitted} more nodes not shown` : 'Diagram is incomplete: scan limit reached';
    lines.push(`  ntrunc["${note}"]`);
    lines.push('  class ntrunc kTruncated');
    lines.push(`  %% truncated: omittedNodes=${omitted} droppedEdges=${droppedEdges} scanLimit=${graph.truncated}`);
  }

  lines.push('  classDef kFolder fill:#e8f1fb,stroke:#7aa6d6,color:#1f2d3d');
  lines.push('  classDef kModule fill:#e9f6ec,stroke:#7bb88a,color:#1f2d3d');
  lines.push('  classDef kPackage fill:#fdf3e3,stroke:#d9a95c,color:#1f2d3d');
  lines.push('  classDef kExternal fill:#f1ecfa,stroke:#a18fd0,color:#1f2d3d');
  lines.push('  classDef kTruncated fill:#fff7d6,stroke:#d4b84a,color:#1f2d3d,stroke-dasharray:4 3');
  return lines.join('\n');
}
