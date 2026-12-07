// Pure helpers for the Architecture Explorer (no React, no DOM; unit-tested).
// Everything here handles repo-derived text (file and folder names) as DATA only: it is never parsed, executed
// or turned into markup. Rule everywhere: anything unknown or missing becomes "not assessed", never "passed".

import { isTerminalAudit } from "@audit/shared";
import type {
  ArchitectureEdgeDto,
  ArchitectureGraphDto,
  ArchitectureNodeDto,
  AuditSummaryDto,
  CoverageResponse,
} from "@audit/shared";
import type { Outcome } from "../OutcomeBadge";

const OUTCOMES: readonly Outcome[] = ["passed", "failed", "not_assessed", "not_applicable", "error"];

/** Unknown outcome strings fall back to not_assessed so a bad value can never read as passed. */
export function normaliseOutcome(o: unknown): Outcome {
  return typeof o === "string" && (OUTCOMES as readonly string[]).includes(o) ? (o as Outcome) : "not_assessed";
}

// ---- Which audit to show ----

/** Latest audit that reached a terminal status (newest createdAt first); undefined when none. */
export function pickLatestTerminalAudit<T extends Pick<AuditSummaryDto, "status" | "createdAt">>(
  audits: readonly T[],
): T | undefined {
  let best: T | undefined;
  for (const a of audits) {
    if (!isTerminalAudit(a.status)) continue;
    // ISO timestamps compare correctly as strings; an unparsable value never wins over a valid one.
    if (!best || Date.parse(a.createdAt) > Date.parse(best.createdAt) || Number.isNaN(Date.parse(best.createdAt))) {
      best = a;
    }
  }
  return best;
}

// ---- Honest state of one check ----

export type CheckState =
  | { kind: "module_not_in_audit" }
  | { kind: "check"; name: string; outcome: Outcome; reasonCode: string | null; reason: string };

const REASON_TEXT: Record<string, string> = {
  not_selected: "This module was not selected for the audit.",
  module_not_implemented: "The scanner for this module was not available for this audit.",
  scanner_error: "The scanner could not finish. No result is claimed.",
  stack_not_applicable: "This check does not apply to the files in this project.",
  not_applicable: "This check does not apply to the files in this project.",
};

/**
 * State of a module's check inside an audit's coverage response (GET /audits/:id/coverage).
 * A module that is absent from the response was not part of the audit. A listed module whose check is
 * missing is "not assessed" (never passed).
 */
export function moduleCheckState(coverage: CoverageResponse, moduleId: string, checkId: string): CheckState {
  const mod = coverage.modules.find((m) => m.moduleId === moduleId);
  if (!mod) return { kind: "module_not_in_audit" };
  const check = mod.checks.find((c) => c.checkId === checkId);
  if (!check) return { kind: "check", name: checkId, outcome: "not_assessed", reasonCode: null, reason: "" };
  const reason = check.reason ?? (check.reasonCode ? (REASON_TEXT[check.reasonCode] ?? "") : "");
  return { kind: "check", name: check.name, outcome: normaliseOutcome(check.outcome), reasonCode: check.reasonCode, reason };
}

// ---- Edge helpers ----

/** Same rule as buildMermaid: only 'confirmed' evidence on a non-'inferred' kind is drawn solid. */
export function isInferredEdge(e: Pick<ArchitectureEdgeDto, "evidence" | "kind">): boolean {
  return e.evidence !== "confirmed" || e.kind === "inferred";
}

export function visibleEdges(graph: ArchitectureGraphDto, evidenceOnly: boolean): ArchitectureEdgeDto[] {
  return evidenceOnly ? graph.edges.filter((e) => !isInferredEdge(e)) : graph.edges;
}

export const EDGE_KIND_TEXT: Record<ArchitectureEdgeDto["kind"], string> = {
  import: "Code import",
  route: "Web route",
  db: "Database access",
  external: "Outside service",
  inferred: "Guessed link",
};

/** "src/app/a.ts:12", or null when the edge has no code location. Plain text only. */
export function edgeLocation(e: Pick<ArchitectureEdgeDto, "file" | "line">): string | null {
  if (e.file === null) return null;
  return e.line === null ? e.file : `${e.file}:${e.line}`;
}

export interface EdgeRow {
  edge: ArchitectureEdgeDto;
  fromLabel: string;
  toLabel: string;
  kindText: string;
  evidenceText: "Confirmed from code" | "Inferred";
  lineStyleText: "solid line" | "dashed line";
  /** file:line for confirmed edges, else the inference note, else an explicit "no detail". */
  where: string;
}

/** Plain explanation shown in the click-an-edge box and the table. */
export function describeEvidence(e: ArchitectureEdgeDto): string {
  const loc = edgeLocation(e);
  if (!isInferredEdge(e)) {
    return loc ? `Confirmed from code at ${loc}.` : "Confirmed from code.";
  }
  const why = e.note && e.note.trim() !== "" ? e.note : "No explanation was stored for this guess.";
  return `Inferred, not proven by a code statement. ${why}`;
}

export function edgeRows(graph: ArchitectureGraphDto, evidenceOnly: boolean): EdgeRow[] {
  const labels = new Map(graph.nodes.map((n) => [n.id, n.label] as const));
  return visibleEdges(graph, evidenceOnly)
    .map((edge) => {
      const inferred = isInferredEdge(edge);
      const loc = edgeLocation(edge);
      return {
        edge,
        fromLabel: labels.get(edge.from) ?? edge.from,
        toLabel: labels.get(edge.to) ?? edge.to,
        kindText: EDGE_KIND_TEXT[edge.kind] ?? "Link",
        evidenceText: inferred ? ("Inferred" as const) : ("Confirmed from code" as const),
        lineStyleText: inferred ? ("dashed line" as const) : ("solid line" as const),
        where: inferred ? (edge.note?.trim() || "No explanation stored") : (loc ?? "No location stored"),
      };
    })
    .sort(
      (a, b) =>
        cmp(a.fromLabel, b.fromLabel) || cmp(a.toLabel, b.toLabel) || cmp(a.kindText, b.kindText) || cmp(a.where, b.where),
    );
}

export function graphStats(graph: ArchitectureGraphDto, evidenceOnly: boolean) {
  const edges = visibleEdges(graph, evidenceOnly);
  const inferred = edges.filter(isInferredEdge).length;
  return { nodes: graph.nodes.length, edges: edges.length, confirmed: edges.length - inferred, inferred };
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// ---- Collapse by folder ----

/** Folder prefix of an id at the given depth. Ids with no '/' (packages, external names) stay as they are. */
export function groupKey(id: string, depth: number): string {
  const parts = id.split("/").filter((p) => p !== "");
  if (parts.length <= depth) return id;
  return parts.slice(0, depth).join("/");
}

/**
 * Smallest-loss grouping for a big graph: the deepest folder depth (1..8) whose group count fits `limit`,
 * or null when the graph already fits. Falls back to depth 1 when nothing fits.
 */
export function autoCollapseDepth(graph: ArchitectureGraphDto, limit = 200): number | null {
  if (graph.nodes.length <= limit) return null;
  for (let d = 8; d >= 1; d--) {
    const groups = new Set(graph.nodes.map((n) => groupKey(n.id, d)));
    if (groups.size <= limit) return d;
  }
  return 1;
}

/**
 * Merges nodes into folder groups. File counts add up; edges between members of the same group disappear;
 * edges of the same (from, to, kind, evidence) merge into one that keeps ONE real example location and says how
 * many were merged. Evidence is never upgraded: confirmed edges only merge with confirmed ones.
 */
export function collapseGraph(graph: ArchitectureGraphDto, depth: number): ArchitectureGraphDto {
  const nodeMap = new Map<string, ArchitectureNodeDto>();
  const counts = new Map<string, number>();
  for (const n of graph.nodes) {
    const key = groupKey(n.id, depth);
    counts.set(key, (counts.get(key) ?? 0) + 1);
    const cur = nodeMap.get(key);
    if (!cur) {
      nodeMap.set(key, { id: key, label: n.id === key ? n.label : key, kind: n.kind, fileCount: n.fileCount });
    } else {
      cur.fileCount += n.fileCount;
      if (n.id === key) {
        cur.label = n.label;
        cur.kind = n.kind;
      }
    }
  }

  const merged = new Map<string, { edge: ArchitectureEdgeDto; count: number }>();
  // Stable pick of the example: sort by file then line first.
  const sorted = [...graph.edges].sort(
    (a, b) => cmp(a.file ?? "", b.file ?? "") || (a.line ?? 0) - (b.line ?? 0) || cmp(a.from, b.from) || cmp(a.to, b.to),
  );
  for (const e of sorted) {
    const from = groupKey(e.from, depth);
    const to = groupKey(e.to, depth);
    if (from === to) continue;
    const key = [from, to, e.kind, isInferredEdge(e) ? "i" : "c"].join("\u0000");
    const cur = merged.get(key);
    if (cur) cur.count += 1;
    else merged.set(key, { edge: { ...e, from, to }, count: 1 });
  }
  const edges = [...merged.values()].map(({ edge, count }) =>
    count > 1
      ? {
          ...edge,
          note: isInferredEdge(edge)
            ? `${count} guessed links merged. Example: ${edge.note ?? "no explanation stored"}`
            : `${count} connections merged; the location shown is one example`,
        }
      : edge,
  );
  return { ...graph, nodes: [...nodeMap.values()], edges };
}

// ---- Search ----

/** Nodes whose label or id contains the query, plus their direct neighbours and the edges touching a match. */
export function searchGraph(graph: ArchitectureGraphDto, query: string): { graph: ArchitectureGraphDto; matches: number } {
  const q = query.trim().toLowerCase();
  if (q === "") return { graph, matches: graph.nodes.length };
  const matched = new Set(
    graph.nodes.filter((n) => n.label.toLowerCase().includes(q) || n.id.toLowerCase().includes(q)).map((n) => n.id),
  );
  const keep = new Set(matched);
  const edges = graph.edges.filter((e) => matched.has(e.from) || matched.has(e.to));
  for (const e of edges) {
    keep.add(e.from);
    keep.add(e.to);
  }
  return { graph: { ...graph, nodes: graph.nodes.filter((n) => keep.has(n.id)), edges }, matches: matched.size };
}

// ---- Mapping a clicked SVG element back to an edge ----
// buildMermaid (packages/shared) numbers nodes n1.. in sorted-id order among the kept nodes and emits edges in a
// sorted order. This replicates that selection so a click on an edge path can be mapped back to graph data.
// A test checks the node numbering against buildMermaid's real output; keep both in step.

export interface MermaidPlan {
  idOf: Map<string, string>;
  /** Edges in emission order with the per-pair occurrence index Mermaid appends to the edge id. */
  edges: { a: string; b: string; index: number; edge: ArchitectureEdgeDto }[];
  omittedNodes: number;
}

export function mermaidPlan(graph: ArchitectureGraphDto, opts: { evidenceOnly?: boolean; maxNodes: number }): MermaidPlan {
  const maxNodes = Math.max(1, Math.floor(opts.maxNodes));
  const sorted = [...graph.nodes].sort((a, b) => b.fileCount - a.fileCount || cmp(a.id, b.id));
  const kept = sorted.slice(0, maxNodes).sort((a, b) => cmp(a.id, b.id));
  const idOf = new Map<string, string>();
  kept.forEach((n, i) => idOf.set(n.id, `n${i + 1}`));
  const ordered = graph.edges
    .filter((e) => !(opts.evidenceOnly && isInferredEdge(e)))
    .filter((e) => idOf.has(e.from) && idOf.has(e.to))
    .sort(
      (x, y) =>
        cmp(x.from, y.from) ||
        cmp(x.to, y.to) ||
        cmp(x.kind, y.kind) ||
        cmp(x.evidence, y.evidence) ||
        cmp(x.file ?? "", y.file ?? "") ||
        (x.line ?? 0) - (y.line ?? 0),
    );
  const seen = new Map<string, number>();
  const edges = ordered.map((edge) => {
    const a = idOf.get(edge.from) as string;
    const b = idOf.get(edge.to) as string;
    const k = `${a}>${b}`;
    const index = seen.get(k) ?? 0;
    seen.set(k, index + 1);
    return { a, b, index, edge };
  });
  return { idOf, edges, omittedNodes: graph.nodes.length - kept.length };
}

/**
 * Reads Mermaid's edge element id such as "L_n1_n2_0" (also "L-n1-n2-0", optionally with a prefix).
 * UNVERIFIED against the installed Mermaid version: if the id format differs this returns null and the click does
 * nothing; the edge table ("Show as list") offers the same detail and is always available.
 */
export function parseEdgeDomId(id: string): { a: string; b: string; index: number } | null {
  const m = /(?:^|[^A-Za-z0-9])L[-_](n\d+)[-_](n\d+)[-_](\d+)$/.exec(id);
  if (!m) return null;
  return { a: m[1] as string, b: m[2] as string, index: Number(m[3]) };
}

export function findClickedEdge(plan: MermaidPlan, ref: { a: string; b: string; index: number }): ArchitectureEdgeDto | null {
  return plan.edges.find((e) => e.a === ref.a && e.b === ref.b && e.index === ref.index)?.edge ?? null;
}

// ---- Zoom ----

export const ZOOM_STEPS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4] as const;

/** Next zoom step in the given direction; stays at the ends; unknown values snap to 1. */
export function nextZoom(current: number, dir: "in" | "out"): number {
  const i = ZOOM_STEPS.findIndex((z) => z === current);
  if (i === -1) return 1;
  const j = dir === "in" ? Math.min(i + 1, ZOOM_STEPS.length - 1) : Math.max(i - 1, 0);
  return ZOOM_STEPS[j] as number;
}

/** [minX, minY, width, height] from an SVG viewBox attribute, or null when missing or invalid. */
export function parseViewBox(v: string | null | undefined): [number, number, number, number] | null {
  if (!v) return null;
  const p = v.trim().split(/[\s,]+/).map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isFinite(n)) || (p[2] as number) <= 0 || (p[3] as number) <= 0) return null;
  return p as [number, number, number, number];
}

/** Pixel size at a zoom level (rounded), or null without a usable viewBox. */
export function zoomedSize(viewBox: string | null | undefined, zoom: number): { width: number; height: number } | null {
  const vb = parseViewBox(viewBox);
  if (!vb || !(zoom > 0)) return null;
  return { width: Math.round(vb[2] * zoom), height: Math.round(vb[3] * zoom) };
}

// ---- Export file names ----

export function exportFileName(ext: "mmd" | "svg", diagram: string, auditId: string): string {
  const short = auditId.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8) || "audit";
  const d = diagram.replace(/[^a-z]/g, "") || "diagram";
  return `architecture-${d}-${short}.${ext}`;
}
