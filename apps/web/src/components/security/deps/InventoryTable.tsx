"use client";

import { useEffect, useState } from "react";
import { ErrorNotice } from "../../projects/ErrorNotice";
import { useAuditDependencies } from "@/lib/security-api";

const PAGE_SIZE = 50;

/** Full package list of the audit (real data), searchable and paged. All values render as text. */
export function InventoryTable({ auditId, ecosystems }: { auditId: string; ecosystems: readonly string[] }) {
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(0);
  const [eco, setEco] = useState<string | null>(null);

  // Debounce typing so each keystroke is not a request; a new audit resets the view.
  useEffect(() => {
    const t = setTimeout(() => {
      setQ(search.trim());
      setPage(0);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);
  useEffect(() => {
    setSearch("");
    setQ("");
    setPage(0);
    setEco(null);
  }, [auditId]);

  const query = useAuditDependencies(auditId, { limit: PAGE_SIZE, offset: page * PAGE_SIZE, q });
  const data = query.data;
  const rows = (data?.packages ?? []).filter((p) => eco === null || p.ecosystem === eco);
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const chip = (active: boolean) =>
    `min-h-[44px] rounded-full border px-3 text-sm focus:outline-none focus:ring-2 focus:ring-security-rose-700 ${
      active ? "border-security-rose-700 bg-security-rose-100 font-medium text-security-rose-900" : "border-slate-300 bg-white text-slate-800 hover:bg-slate-50"
    }`;
  const pager =
    "min-h-[44px] rounded-lg border border-security-rose-700 px-4 text-sm font-medium text-security-rose-900 hover:bg-security-rose-50 focus:outline-none focus:ring-2 focus:ring-security-rose-700 disabled:cursor-not-allowed disabled:opacity-50";

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="deps-search" className="text-sm font-medium">
          Search by package name
        </label>
        <input
          id="deps-search"
          type="search"
          value={search}
          maxLength={100}
          onChange={(e) => setSearch(e.target.value)}
          className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm"
        />
      </div>
      {ecosystems.length > 1 ? (
        <div role="group" aria-label="Filter this page by ecosystem" className="flex flex-wrap gap-2">
          <button type="button" aria-pressed={eco === null} onClick={() => setEco(null)} className={chip(eco === null)}>
            All ecosystems
          </button>
          {ecosystems.map((e) => (
            <button key={e} type="button" aria-pressed={eco === e} onClick={() => setEco(e)} className={chip(eco === e)}>
              {e}
            </button>
          ))}
        </div>
      ) : null}

      {query.isPending ? (
        <div role="status" aria-label="Loading packages" className="space-y-2">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="h-10 animate-pulse rounded-lg bg-security-rose-50" />
          ))}
        </div>
      ) : query.error && !data ? (
        <ErrorNotice title="Could not load the package list" error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <>
          {query.error ? <ErrorNotice title="Could not refresh the package list" error={query.error} onRetry={() => void query.refetch()} /> : null}
          {rows.length === 0 ? (
            <p className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
              {q || eco ? "No packages match this search." : "No packages were recorded for this audit."}
            </p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-security-rose-200">
              <table className="w-full min-w-[720px] text-left text-sm">
                <caption className="sr-only">Packages found in the lockfiles and manifests</caption>
                <thead className="bg-security-rose-50 text-security-rose-900">
                  <tr>
                    <th scope="col" className="px-4 py-3 font-semibold">Package</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Version</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Ecosystem</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Type</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Licence</th>
                    <th scope="col" className="px-4 py-3 font-semibold">File</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {rows.map((p) => (
                    <tr key={`${p.ecosystem}:${p.name}:${p.version}:${p.file}`}>
                      <td className="px-4 py-2 font-mono text-xs">{p.name}</td>
                      <td className="px-4 py-2 font-mono text-xs">{p.version}</td>
                      <td className="px-4 py-2 text-xs">{p.ecosystem}</td>
                      <td className="px-4 py-2 text-xs">
                        {p.relationship === "direct" ? "Direct" : p.relationship === "indirect" ? "Indirect" : "Unknown"}
                      </td>
                      <td className="px-4 py-2 text-xs">{p.licenses.length > 0 ? p.licenses.join(", ") : "Unknown"}</td>
                      <td className="px-4 py-2 font-mono text-xs">{p.file}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-600" aria-live="polite">
              {total} {total === 1 ? "package" : "packages"}
              {q ? " match" : ""}. Page {Math.min(page + 1, pages)} of {pages}.
            </p>
            <div className="flex gap-2">
              <button type="button" className={pager} disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>
                Previous
              </button>
              <button type="button" className={pager} disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)}>
                Next
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
