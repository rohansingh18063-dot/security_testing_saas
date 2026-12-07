"use client";

import type { DbEntityDto } from "@audit/shared";
import { useEffect, useMemo, useState } from "react";
import { clampText, filterEntities, kindLabel, nullableLabel, paginate, primaryKeyColumns, sourceLabel } from "./format";

const PAGE_SIZE = 25;

/**
 * Tables and models found in schema files. Columns open per row (native details element,
 * keyboard accessible). Every value is repo-derived and rendered as text. Column defaults
 * are never ingested, so none are shown.
 */
export function EntityTable({ auditId, entities, sources }: { auditId: string; entities: readonly DbEntityDto[]; sources: readonly string[] }) {
  const [search, setSearch] = useState("");
  const [source, setSource] = useState<string | null>(null);
  const [page, setPage] = useState(0);

  useEffect(() => {
    setSearch("");
    setSource(null);
    setPage(0);
  }, [auditId]);

  const filtered = useMemo(() => filterEntities(entities, { q: search, source }), [entities, search, source]);
  const view = paginate(filtered, page, PAGE_SIZE);

  const chip = (active: boolean) =>
    `min-h-[44px] rounded-full border px-3 text-sm focus:outline-none focus:ring-2 focus:ring-security-rose-700 ${
      active ? "border-security-rose-700 bg-security-rose-100 font-medium text-security-rose-900" : "border-slate-300 bg-white text-slate-800 hover:bg-slate-50"
    }`;
  const pager =
    "min-h-[44px] rounded-lg border border-security-rose-700 px-4 text-sm font-medium text-security-rose-900 hover:bg-security-rose-50 focus:outline-none focus:ring-2 focus:ring-security-rose-700 disabled:cursor-not-allowed disabled:opacity-50";

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="db-search" className="text-sm font-medium">
          Search tables, columns or files
        </label>
        <input
          id="db-search"
          type="search"
          value={search}
          maxLength={100}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(0);
          }}
          className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm"
        />
      </div>
      {sources.length > 1 ? (
        <div role="group" aria-label="Filter by source" className="flex flex-wrap gap-2">
          <button type="button" aria-pressed={source === null} onClick={() => { setSource(null); setPage(0); }} className={chip(source === null)}>
            All sources
          </button>
          {sources.map((s) => (
            <button key={s} type="button" aria-pressed={source === s} onClick={() => { setSource(s); setPage(0); }} className={chip(source === s)}>
              {sourceLabel(s)}
            </button>
          ))}
        </div>
      ) : null}

      {view.total === 0 ? (
        <p className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">Nothing matches this search.</p>
      ) : (
        <ul className="divide-y divide-slate-200 rounded-xl border border-security-rose-200">
          {view.items.map((e) => {
            const pk = primaryKeyColumns(e);
            return (
              <li key={`${e.source}:${e.file}:${e.name}`}>
                <details className="group">
                  <summary className="flex min-h-[44px] cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-security-rose-700">
                    <span className="break-all font-mono text-sm font-semibold">{e.name}</span>
                    <span className="rounded-full border border-slate-300 bg-slate-50 px-2 py-0.5 text-xs">{kindLabel(e.kind)}</span>
                    <span className="text-xs text-slate-700">
                      {e.columns.length} {e.columns.length === 1 ? "column" : "columns"}
                    </span>
                    <span className="text-xs text-slate-700">{sourceLabel(e.source)}</span>
                    {e.kind === "table" && e.columns.length > 0 && pk.length === 0 ? (
                      <span className="rounded-full border border-performance-amber-200 bg-performance-amber-50 px-2 py-0.5 text-xs text-performance-amber-900">
                        No primary key found
                      </span>
                    ) : null}
                  </summary>
                  <div className="space-y-2 bg-slate-50 px-4 py-3">
                    <p className="break-all font-mono text-xs text-slate-700">{e.file}</p>
                    {e.columns.length === 0 ? (
                      <p className="text-sm text-slate-700">No columns could be read from this definition.</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full min-w-[480px] text-left text-sm">
                          <caption className="sr-only">Columns of {e.name}</caption>
                          <thead className="text-slate-700">
                            <tr>
                              <th scope="col" className="px-2 py-1 font-semibold">Column</th>
                              <th scope="col" className="px-2 py-1 font-semibold">Type</th>
                              <th scope="col" className="px-2 py-1 font-semibold">Can be empty</th>
                              <th scope="col" className="px-2 py-1 font-semibold">Primary key</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200">
                            {e.columns.map((c) => (
                              <tr key={c.name}>
                                <td className="px-2 py-1 font-mono text-xs">{clampText(c.name, 80)}</td>
                                <td className="px-2 py-1 font-mono text-xs">{clampText(c.type)}</td>
                                <td className="px-2 py-1 text-xs">{nullableLabel(c.nullable)}</td>
                                <td className="px-2 py-1 text-xs">{c.primaryKey ? "Yes" : "No"}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </details>
              </li>
            );
          })}
        </ul>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-slate-600" aria-live="polite">
          {view.total} {view.total === 1 ? "table or model" : "tables and models"}
          {view.total !== entities.length ? " match" : ""}. Page {view.page + 1} of {view.pages}.
        </p>
        <div className="flex gap-2">
          <button type="button" className={pager} disabled={view.page === 0} onClick={() => setPage(view.page - 1)}>
            Previous
          </button>
          <button type="button" className={pager} disabled={view.page + 1 >= view.pages} onClick={() => setPage(view.page + 1)}>
            Next
          </button>
        </div>
      </div>
    </div>
  );
}
