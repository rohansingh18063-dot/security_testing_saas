import type { ArchitectureEdgeDto, ArchitectureGraphDto } from "@audit/shared";
import { describeEvidence, EDGE_KIND_TEXT, isInferredEdge } from "./architecture-view";

/** Box that explains one connection: where it was seen (file:line) or why it is only a guess. Plain text only. */
export function EdgeDetail({ edge, graph }: { edge: ArchitectureEdgeDto | null; graph: ArchitectureGraphDto }) {
  if (!edge) {
    return (
      <p aria-live="polite" className="rounded-xl border border-dashed border-slate-300 p-3 text-sm text-slate-700">
        Click a line in the diagram, or choose Details in the list, to see where a connection comes from.
      </p>
    );
  }
  const labels = new Map(graph.nodes.map((n) => [n.id, n.label] as const));
  const inferred = isInferredEdge(edge);
  return (
    <section
      aria-live="polite"
      aria-label="Connection details"
      className={`space-y-1 rounded-xl border p-3 text-sm ${
        inferred
          ? "border-dashed border-architecture-indigo-700 bg-white text-slate-900"
          : "border-architecture-indigo-200 bg-architecture-indigo-50 text-architecture-indigo-900"
      }`}
    >
      <p className="font-semibold break-all">
        {labels.get(edge.from) ?? edge.from} to {labels.get(edge.to) ?? edge.to}
      </p>
      <p>
        {EDGE_KIND_TEXT[edge.kind] ?? "Link"}. {inferred ? "Dashed line: inferred." : "Solid line: confirmed from code."}
      </p>
      <p className="break-all">{describeEvidence(edge)}</p>
      {inferred ? (
        <p className="text-slate-700">
          An inferred link is a guess from names or folder layout. It may be wrong, so check the code before relying on it.
        </p>
      ) : null}
    </section>
  );
}
