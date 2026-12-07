"use client";

import {
  buildMermaid,
  type ArchitectureDiagramKind,
  type ArchitectureEdgeDto,
  type ArchitectureGraphDto,
} from "@audit/shared";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { ApiError } from "@/lib/api-client";
import { useArchitectureGraph, useAuditCoverage } from "@/lib/architecture-api";
import {
  autoCollapseDepth,
  collapseGraph,
  edgeRows,
  exportFileName,
  findClickedEdge,
  graphStats,
  mermaidPlan,
  moduleCheckState,
  nextZoom,
  searchGraph,
} from "./architecture-view";
import { CheckStatePanel } from "./CheckStatePanel";
import { downloadText } from "./download";
import { EdgeDetail } from "./EdgeDetail";
import { EdgeTable } from "./EdgeTable";
import { MermaidDiagram, type MermaidRendered } from "./MermaidDiagram";
import { buildExportSvg } from "./svg-sanitize";

const DIAGRAMS: { key: ArchitectureDiagramKind; label: string; help: string }[] = [
  { key: "folders", label: "Folders", help: "How the folders of your code depend on each other." },
  { key: "modules", label: "Modules", help: "How the modules or packages of your code depend on each other." },
  {
    key: "system",
    label: "System",
    help: "How the parts of the system connect to each other and to outside services. Many of these links are guesses.",
  },
];

type GroupChoice = "auto" | "off" | "1" | "2" | "3" | "4";

const btn =
  "min-h-[44px] rounded-lg border border-architecture-indigo-200 bg-white px-4 text-sm font-medium text-architecture-indigo-700 hover:bg-architecture-indigo-50 focus:outline-none focus:ring-2 focus:ring-architecture-indigo-700 disabled:cursor-not-allowed disabled:opacity-50";
const field = "min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm";

/** Architecture Explorer body for one finished audit. Honest states first; diagram only from a passed check. */
export function ArchitectureExplorer({ auditId }: { auditId: string }) {
  const coverage = useAuditCoverage(auditId);
  const state = coverage.data ? moduleCheckState(coverage.data, "10", "arch_graph") : null;
  const canLoad = state?.kind === "check" && state.outcome === "passed";

  const [diagram, setDiagram] = useState<ArchitectureDiagramKind>("folders");
  const graph = useArchitectureGraph(auditId, diagram, canLoad);

  if (coverage.isPending) {
    return <div role="status" aria-label="Loading audit results" className="h-32 animate-pulse rounded-xl bg-architecture-indigo-50" />;
  }
  if (coverage.error || !state) {
    return <ErrorNotice title="Could not load the audit results" error={coverage.error} onRetry={() => void coverage.refetch()} />;
  }
  if (state.kind === "module_not_in_audit" || state.outcome !== "passed") {
    return <CheckStatePanel state={state} moduleName="Architecture" />;
  }

  return (
    <div className="space-y-4">
      <div role="group" aria-label="Diagram" className="flex flex-wrap gap-2">
        {DIAGRAMS.map((d) => (
          <button
            key={d.key}
            type="button"
            aria-pressed={diagram === d.key}
            onClick={() => setDiagram(d.key)}
            className={`min-h-[44px] rounded-lg border px-4 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-architecture-indigo-700 ${
              diagram === d.key
                ? "border-architecture-indigo-700 bg-architecture-indigo-100 text-architecture-indigo-900"
                : "border-architecture-indigo-200 bg-white text-architecture-indigo-700 hover:bg-architecture-indigo-50"
            }`}
          >
            {d.label}
          </button>
        ))}
      </div>
      <p className="text-sm text-slate-700">{DIAGRAMS.find((d) => d.key === diagram)?.help}</p>

      {graph.isPending ? (
        <div role="status" aria-label="Loading the diagram data" className="h-48 animate-pulse rounded-xl bg-architecture-indigo-50" />
      ) : graph.error ? (
        graph.error instanceof ApiError && graph.error.status === 404 ? (
          <EmptyState
            title="No diagram data was stored for this audit"
            description="The audit says the architecture check finished, but no data for this diagram was found. Run a new audit to try again."
            action={<Link href="/audits/new" className="text-architecture-indigo-700 underline">Start an audit</Link>}
          />
        ) : (
          <ErrorNotice title="Could not load the diagram data" error={graph.error} onRetry={() => void graph.refetch()} />
        )
      ) : (
        <GraphView key={`${auditId}:${diagram}`} auditId={auditId} graph={graph.data} />
      )}
    </div>
  );
}

function GraphView({ auditId, graph }: { auditId: string; graph: ArchitectureGraphDto }) {
  const [evidenceOnly, setEvidenceOnly] = useState(false);
  const [search, setSearch] = useState("");
  const [group, setGroup] = useState<GroupChoice>("auto");
  const [maxNodes, setMaxNodes] = useState(150);
  const [zoom, setZoom] = useState(1);
  const [asList, setAsList] = useState(false);
  const [selected, setSelected] = useState<ArchitectureEdgeDto | null>(null);
  const [rendered, setRendered] = useState<MermaidRendered | null>(null);

  // Collapse by folder: automatic for big graphs, or chosen by hand.
  const autoDepth = useMemo(() => autoCollapseDepth(graph), [graph]);
  const depth = group === "off" ? null : group === "auto" ? autoDepth : Number(group);
  const grouped = useMemo(() => (depth === null ? graph : collapseGraph(graph, depth)), [graph, depth]);
  const searched = useMemo(() => searchGraph(grouped, search), [grouped, search]);
  const view = searched.graph;

  const plan = useMemo(() => mermaidPlan(view, { evidenceOnly, maxNodes }), [view, evidenceOnly, maxNodes]);
  const text = useMemo(() => buildMermaid(view, { evidenceOnly, maxNodes }), [view, evidenceOnly, maxNodes]);
  const rows = useMemo(() => edgeRows(view, evidenceOnly), [view, evidenceOnly]);
  const stats = useMemo(() => graphStats(view, evidenceOnly), [view, evidenceOnly]);

  // A selected edge belongs to one specific view; drop it when the view changes.
  useEffect(() => setSelected(null), [view, evidenceOnly, maxNodes]);

  if (graph.nodes.length === 0) {
    return (
      <EmptyState
        title="Nothing to draw for this diagram"
        description="The scan finished but found no parts to show for this diagram. This does not mean the project has no structure, only that nothing was detected."
      />
    );
  }

  return (
    <div className="space-y-4">
      {graph.truncated ? (
        <p role="note" className="rounded-xl border border-performance-amber-200 bg-performance-amber-50 p-3 text-sm text-performance-amber-900">
          This diagram is incomplete: the scan reached its size limit and left some parts out. What is shown is real, but
          more exists than is drawn.
        </p>
      ) : null}
      {depth !== null ? (
        <p role="note" className="rounded-xl border border-architecture-indigo-200 bg-architecture-indigo-50 p-3 text-sm text-architecture-indigo-900">
          Folders are grouped to depth {depth} so the diagram stays readable ({graph.nodes.length} parts became{" "}
          {grouped.nodes.length}). Change this under &quot;Group folders&quot;.
        </p>
      ) : null}
      {plan.omittedNodes > 0 ? (
        <p role="note" className="rounded-xl border border-architecture-indigo-200 bg-architecture-indigo-50 p-3 text-sm text-architecture-indigo-900">
          The diagram shows the {maxNodes} parts with the most files; {plan.omittedNodes} more are not drawn. The list below
          still includes every connection that matches your filters.
        </p>
      ) : null}

      {/* Legend: line style AND words, so colour or dash style is never the only signal. */}
      <ul aria-label="Legend" className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
        <li className="flex items-center gap-2">
          <svg width="40" height="8" aria-hidden="true">
            <line x1="0" y1="4" x2="40" y2="4" stroke="currentColor" strokeWidth="2" />
          </svg>
          Solid line: confirmed from code (file and line known)
        </li>
        <li className="flex items-center gap-2">
          <svg width="40" height="8" aria-hidden="true">
            <line x1="0" y1="4" x2="40" y2="4" stroke="currentColor" strokeWidth="2" strokeDasharray="5 4" />
          </svg>
          Dashed line: inferred, a guess from names or structure
        </li>
      </ul>

      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm font-medium">
          Search
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Part of a folder or module name"
            className={`${field} w-64`}
          />
        </label>
        <label className="flex min-h-[44px] items-center gap-2 text-sm font-medium">
          <input type="checkbox" checked={evidenceOnly} onChange={(e) => setEvidenceOnly(e.target.checked)} className="h-5 w-5" />
          Only connections proven by code
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Group folders
          <select value={group} onChange={(e) => setGroup(e.target.value as GroupChoice)} className={field}>
            <option value="auto">Automatic</option>
            <option value="off">No grouping</option>
            <option value="1">Top level only</option>
            <option value="2">Two levels</option>
            <option value="3">Three levels</option>
            <option value="4">Four levels</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Draw up to
          <select value={maxNodes} onChange={(e) => setMaxNodes(Number(e.target.value))} className={field}>
            {[50, 150, 300, 600].map((n) => (
              <option key={n} value={n}>
                {n} parts
              </option>
            ))}
          </select>
        </label>
      </div>
      {search.trim() !== "" ? (
        <p className="text-sm text-slate-700" aria-live="polite">
          {searched.matches === 0
            ? "No part matches this search."
            : `${searched.matches} matching part${searched.matches === 1 ? "" : "s"}, shown with the parts they connect to.`}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={btn} onClick={() => setAsList((v) => !v)} aria-pressed={asList}>
          {asList ? "Show as diagram" : "Show as list"}
        </button>
        {!asList ? (
          <>
            <button type="button" className={btn} onClick={() => setZoom((z) => nextZoom(z, "out"))} aria-label="Zoom out">
              −
            </button>
            <span className="min-w-[4rem] text-center text-sm" aria-live="polite">
              {Math.round(zoom * 100)}%
            </span>
            <button type="button" className={btn} onClick={() => setZoom((z) => nextZoom(z, "in"))} aria-label="Zoom in">
              +
            </button>
            <button type="button" className={btn} onClick={() => setZoom(1)}>
              Reset zoom
            </button>
          </>
        ) : null}
        <span className="mx-1 hidden h-6 border-l border-slate-300 sm:inline" aria-hidden="true" />
        <button type="button" className={btn} onClick={() => downloadText(exportFileName("mmd", graph.diagram, auditId), "text/plain", text)}>
          Export Mermaid
        </button>
        <button
          type="button"
          className={btn}
          disabled={!rendered || asList}
          title={asList ? "Switch to the diagram to export it as SVG" : undefined}
          onClick={() => {
            if (rendered) downloadText(exportFileName("svg", graph.diagram, auditId), "image/svg+xml", buildExportSvg(rendered));
          }}
        >
          Export SVG
        </button>
      </div>

      <p className="text-sm text-slate-700" aria-live="polite">
        {stats.nodes} parts, {stats.edges} connections ({stats.confirmed} confirmed, {stats.inferred} inferred).
        {" "}
        This is a map of how the code is connected, not a security result.
      </p>

      {rows.length === 0 && view.nodes.length > 0 ? (
        <p role="note" className="text-sm text-slate-700">
          {evidenceOnly
            ? "No connection is proven by code with these filters. Turn off the filter to see inferred links."
            : "No connections were found between these parts."}
        </p>
      ) : null}

      {asList ? (
        <EdgeTable rows={rows} selected={selected} onSelect={setSelected} />
      ) : (
        // Rendered even for 0 edges: the parts themselves are still real findings of the scan.
        <MermaidDiagram
          text={text}
          zoom={zoom}
          label={`${graph.diagram} diagram with ${stats.nodes} parts and ${stats.edges} connections`}
          onRendered={setRendered}
          onEdgeClick={(ref) => setSelected(findClickedEdge(plan, ref))}
        />
      )}

      <EdgeDetail edge={selected} graph={view} />
    </div>
  );
}
