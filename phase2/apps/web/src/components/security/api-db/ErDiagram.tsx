"use client";

import { buildErMermaid, type DbSchemaResponse } from "@audit/shared";
import { useMemo } from "react";
// Owned by workstream B (b6) in the same staged tree. Props: { text: string; label: string } (see MermaidDiagram.tsx).
// The component must render with Mermaid securityLevel "strict" and never inject HTML; buildErMermaid
// already escapes labels, and this wrapper passes nothing else.
import { MermaidDiagram } from "@/components/architecture/MermaidDiagram";
import { erSubset } from "./format";

/** Entity-relationship diagram of the parsed schema files (not of a live database). */
export function ErDiagram({ schema }: { schema: DbSchemaResponse }) {
  const { subset, trimmed } = useMemo(() => {
    const r = erSubset(schema);
    return { subset: r.schema, trimmed: r.trimmed };
  }, [schema]);

  if (subset.entities.length === 0) return null;
  return (
    <div className="space-y-2">
      {trimmed ? (
        <p role="note" className="rounded-xl border border-performance-amber-200 bg-performance-amber-50 p-3 text-sm text-performance-amber-900">
          The diagram shows only the first {subset.entities.length} tables by name, so it stays readable. The table
          list above has everything that was found.
        </p>
      ) : null}
      <MermaidDiagram
        text={buildErMermaid(subset)}
        label="Entity-relationship diagram built from schema files"
      />
    </div>
  );
}
