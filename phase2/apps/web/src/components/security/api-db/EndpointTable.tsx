"use client";

import type { ApiEndpointDto } from "@audit/shared";
import { useEffect, useMemo, useState } from "react";
import { AuthChip, MethodChip } from "./Chips";
import {
  AUTH_NONE_TEXT,
  filterEndpoints,
  groupByFile,
  needsAuthReview,
  normaliseMethod,
  paginate,
  sortEndpoints,
  summariseInventory,
} from "./format";

const PAGE_SIZE = 50;

/**
 * The endpoint inventory: search, method filter, "worth a manual look" filter,
 * grouped by file, paged. All values (paths, files, params) are repo-derived and
 * rendered as plain text only. The whole list is already in memory (capped by the API
 * at 5000), so filtering is local.
 */
export function EndpointTable({
  auditId,
  endpoints,
  total,
  truncated,
}: {
  auditId: string;
  endpoints: readonly ApiEndpointDto[];
  total: number;
  truncated: boolean;
}) {
  const [search, setSearch] = useState("");
  const [method, setMethod] = useState<string | null>(null);
  const [reviewOnly, setReviewOnly] = useState(false);
  const [page, setPage] = useState(0);

  // A different audit starts from a clean view.
  useEffect(() => {
    setSearch("");
    setMethod(null);
    setReviewOnly(false);
    setPage(0);
  }, [auditId]);

  const sorted = useMemo(() => sortEndpoints(endpoints), [endpoints]);
  const summary = useMemo(() => summariseInventory(sorted), [sorted]);
  const filtered = useMemo(
    () => filterEndpoints(sorted, { q: search, method, needsReviewOnly: reviewOnly }),
    [sorted, search, method, reviewOnly],
  );
  const view = paginate(filtered, page, PAGE_SIZE);
  const groups = groupByFile(view.items);

  const chip = (active: boolean) =>
    `min-h-[44px] rounded-full border px-3 text-sm focus:outline-none focus:ring-2 focus:ring-security-rose-700 ${
      active ? "border-security-rose-700 bg-security-rose-100 font-medium text-security-rose-900" : "border-slate-300 bg-white text-slate-800 hover:bg-slate-50"
    }`;
  const pager =
    "min-h-[44px] rounded-lg border border-security-rose-700 px-4 text-sm font-medium text-security-rose-900 hover:bg-security-rose-50 focus:outline-none focus:ring-2 focus:ring-security-rose-700 disabled:cursor-not-allowed disabled:opacity-50";

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="api-search" className="text-sm font-medium">
          Search routes, files or frameworks
        </label>
        <input
          id="api-search"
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

      <div role="group" aria-label="Filter by method" className="flex flex-wrap gap-2">
        <button type="button" aria-pressed={method === null} onClick={() => { setMethod(null); setPage(0); }} className={chip(method === null)}>
          All methods ({summary.total})
        </button>
        {summary.byMethod.map(({ method: m, count }) => (
          <button key={m} type="button" aria-pressed={method === m} onClick={() => { setMethod(m); setPage(0); }} className={chip(method === m)}>
            {m} ({count})
          </button>
        ))}
      </div>

      {summary.needsReview > 0 ? (
        <label className="flex min-h-[44px] items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={reviewOnly}
            onChange={(e) => {
              setReviewOnly(e.target.checked);
              setPage(0);
            }}
            className="h-5 w-5"
          />
          <span>
            Only routes that change data and have no authentication middleware detected ({summary.needsReview})
          </span>
        </label>
      ) : null}

      <p className="text-xs text-slate-600">
        The authentication column is a guess from the code (a heuristic). &quot;{AUTH_NONE_TEXT}&quot; does not
        mean a route is open, and &quot;Auth detected&quot; does not mean it is protected. Verify manually.
      </p>
      {truncated ? (
        <p role="note" className="rounded-xl border border-performance-amber-200 bg-performance-amber-50 p-3 text-sm text-performance-amber-900">
          The list was cut at its size limit ({total} routes found in total). Routes beyond the limit are not shown and
          were not assessed.
        </p>
      ) : null}

      {view.total === 0 ? (
        <p className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
          No routes match these filters.
        </p>
      ) : (
        <div className="space-y-4">
          {groups.map((g) => (
            <section key={g.file} aria-label={`Routes in ${g.file}`} className="overflow-x-auto rounded-xl border border-security-rose-200">
              <h3 className="bg-security-rose-50 px-4 py-2 font-mono text-xs font-semibold text-security-rose-900">{g.file}</h3>
              <table className="w-full min-w-[640px] text-left text-sm">
                <caption className="sr-only">Routes found in {g.file}</caption>
                <thead className="text-slate-700">
                  <tr>
                    <th scope="col" className="px-4 py-2 font-semibold">Method</th>
                    <th scope="col" className="px-4 py-2 font-semibold">Path</th>
                    <th scope="col" className="px-4 py-2 font-semibold">Line</th>
                    <th scope="col" className="px-4 py-2 font-semibold">Framework</th>
                    <th scope="col" className="px-4 py-2 font-semibold">Authentication (heuristic)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {g.endpoints.map((e) => (
                    <tr key={e.id}>
                      <td className="px-4 py-2"><MethodChip method={e.method} /></td>
                      <td className="px-4 py-2">
                        {/* Text node only: the path comes from the scanned repo. */}
                        <span className="break-all font-mono text-xs">{e.path}</span>
                        {e.params.length > 0 ? (
                          <span className="mt-1 block text-xs text-slate-600">
                            Parameters: <span className="font-mono">{e.params.join(", ")}</span>
                          </span>
                        ) : null}
                      </td>
                      <td className="px-4 py-2 font-mono text-xs">{e.line}</td>
                      <td className="px-4 py-2 text-xs">{e.framework}</td>
                      <td className="px-4 py-2">
                        <AuthChip auth={e.auth} />
                        {needsAuthReview(e) ? (
                          <span className="mt-1 block text-xs text-slate-700">
                            {normaliseMethod(e.method)} changes data: worth a manual look.
                          </span>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-slate-600" aria-live="polite">
          {view.total} {view.total === 1 ? "route" : "routes"}
          {view.total !== summary.total ? " match" : ""}. Page {view.page + 1} of {view.pages}.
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
