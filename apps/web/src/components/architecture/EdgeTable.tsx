"use client";

import { useState } from "react";
import type { ArchitectureEdgeDto } from "@audit/shared";
import type { EdgeRow } from "./architecture-view";

const PAGE = 200;

/** Edge list: the always-available (screen reader friendly) alternative to the diagram. All cells are plain text. */
export function EdgeTable({
  rows,
  selected,
  onSelect,
}: {
  rows: readonly EdgeRow[];
  selected: ArchitectureEdgeDto | null;
  onSelect: (edge: ArchitectureEdgeDto) => void;
}) {
  const [shown, setShown] = useState(PAGE);
  if (rows.length === 0) {
    return <p className="text-sm text-slate-700">There are no connections to list with the current filters.</p>;
  }
  const visible = rows.slice(0, shown);
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto rounded-xl border border-architecture-indigo-200">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Connections between parts of the project</caption>
          <thead className="bg-architecture-indigo-50 text-architecture-indigo-900">
            <tr>
              <th scope="col" className="px-3 py-2">From</th>
              <th scope="col" className="px-3 py-2">To</th>
              <th scope="col" className="px-3 py-2">Kind</th>
              <th scope="col" className="px-3 py-2">Evidence</th>
              <th scope="col" className="px-3 py-2">Where or why</th>
              <th scope="col" className="px-3 py-2"><span className="sr-only">Details</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {visible.map((r, i) => (
              <tr key={i} className={r.edge === selected ? "bg-architecture-indigo-50" : undefined}>
                <td className="break-all px-3 py-2">{r.fromLabel}</td>
                <td className="break-all px-3 py-2">{r.toLabel}</td>
                <td className="px-3 py-2">{r.kindText}</td>
                <td className="px-3 py-2">
                  {r.evidenceText} <span className="text-slate-600">({r.lineStyleText})</span>
                </td>
                <td className="break-all px-3 py-2">{r.where}</td>
                <td className="px-3 py-2">
                  <button
                    type="button"
                    onClick={() => onSelect(r.edge)}
                    aria-label={`Show details for ${r.fromLabel} to ${r.toLabel}`}
                    className="min-h-[44px] rounded-lg border border-architecture-indigo-200 px-3 text-architecture-indigo-700 hover:bg-architecture-indigo-50 focus:outline-none focus:ring-2 focus:ring-architecture-indigo-700"
                  >
                    Details
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-sm text-slate-600">
        Showing {visible.length} of {rows.length} connections.
      </p>
      {visible.length < rows.length ? (
        <button
          type="button"
          onClick={() => setShown((n) => n + PAGE)}
          className="min-h-[44px] rounded-lg border border-architecture-indigo-200 px-4 text-sm font-medium text-architecture-indigo-700 hover:bg-architecture-indigo-50 focus:outline-none focus:ring-2 focus:ring-architecture-indigo-700"
        >
          Show more
        </button>
      ) : null}
    </div>
  );
}
